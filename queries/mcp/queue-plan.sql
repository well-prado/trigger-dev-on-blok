-- What a change to a queue does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (
  SELECT CAST(:action AS text) AS action, CAST(:limit AS integer) AS per_key, CAST(:percent AS numeric) AS percent, CAST(:totalLimit AS integer) AS total
), here AS (SELECT * FROM environments WHERE id = :environmentId),
q AS (
  SELECT q.*, COALESCE(q.limit_override, q.concurrency_limit) AS per_key, COALESCE(q.total_override, q.total_limit) AS total, d.archived_at, starts_with(q.name, 'limit/') AS is_limit,
    CASE WHEN starts_with(q.name, 'limit/') THEN 'concurrency limit' ELSE 'queue' END || ' ' || to_json(regexp_replace(q.name, '^(task|limit)/', '')) || ' (' || q.id || ')' AS shown
  FROM queues q LEFT JOIN dashboard_queues d ON d.queue_id = q.id WHERE q.id = :queueId AND q.environment_id = :environmentId
)
SELECT CASE
    WHEN a.action = 'override' AND a.percent IS NOT NULL AND num_nonnulls(a.per_key, a.total) > 0 THEN 'Pass percent on its own, or limit and/or totalLimit'
    WHEN a.action = 'override' AND num_nonnulls(a.per_key, a.percent, a.total) = 0 THEN 'Pass limit, percent or totalLimit'
    WHEN a.per_key NOT BETWEEN 0 AND e.max_concurrency THEN format('Per-key limit must be a whole number between 0 and the environment limit of %s', e.max_concurrency)
    WHEN a.total NOT BETWEEN 1 AND e.max_concurrency THEN format('Total limit must be a whole number between 1 and the environment limit of %s', e.max_concurrency)
    WHEN a.percent <= 0 OR a.percent > 100 THEN 'Percentage must be greater than 0 and less than or equal to 100'
    WHEN e.archived_at IS NOT NULL THEN 'This branch is archived'
    WHEN e.type = 'PREVIEW' AND e.parent_id IS NULL THEN 'The preview environment itself runs nothing. Pass branch to choose a preview branch'
    WHEN q.id IS NULL THEN 'Queue not found. Use list_queues to see the queues in this environment'
    WHEN a.action = 'pause' AND q.paused THEN format('%s is already paused', q.id)
    WHEN a.action = 'resume' AND NOT q.paused THEN format('%s is not paused', q.id)
    WHEN a.action = 'reset' AND q.limit_overridden_at IS NULL AND q.total_overridden_at IS NULL THEN format('%s has no concurrency override', q.id)
    WHEN a.action = 'override' AND (a.per_key IS NULL OR q.limit_override = a.per_key AND q.limit_override_percent IS NULL) AND (a.percent IS NULL OR q.limit_override_percent = a.percent)
      AND (a.total IS NULL OR q.total_override = a.total) THEN format('%s already has this override', q.id)
    WHEN a.action IN ('archive', 'unarchive') AND q.is_limit THEN format('%s is a named concurrency limit, not a queue. Only queues are archived', q.id)
    WHEN a.action = 'archive' AND q.archived_at IS NOT NULL THEN format('%s is already archived', q.id)
    WHEN a.action = 'archive' THEN rtrim(archive_problem(e.id, q.id) ->> 'reason', '.')
    WHEN a.action = 'unarchive' AND q.archived_at IS NULL THEN format('%s is not archived', q.id) END AS problem,
  concat_ws(E'\n', CASE a.action
    WHEN 'pause' THEN format(E'Pause %s.\nNo new run starts on it: runs already waiting and runs triggered later wait until it is resumed.\nRuns already executing are not stopped; they finish normally.\nIt stays paused through deploys until it is resumed.', q.shown)
    WHEN 'resume' THEN format(E'Resume %s.\nWaiting runs start again, up to its per-key limit of %s and a total limit of %s.', q.shown, COALESCE(CAST(q.per_key AS text), 'none'), COALESCE(CAST(q.total AS text), 'none'))
    WHEN 'archive' THEN format(E'Archive %s.\nIt is hidden from the queue list. Its limits and tasks stay as they are.\nA deploy that declares it again brings it back, and unarchive_queue undoes this.', q.shown)
    WHEN 'unarchive' THEN format(E'Unarchive %s.\nIt shows in the queue list again. Its runs and limits stay as they are.', q.shown)
    WHEN 'override' THEN concat_ws(E'\n', format('Override the concurrency of %s.', q.shown),
      'Per-key limit: ' || COALESCE(CAST(q.per_key AS text), 'none') || ' → ' || COALESCE(CAST(a.per_key AS text), GREATEST(1, floor(e.max_concurrency * a.percent / 100)) || format(' (%s%% of the environment limit of %s)', a.percent, e.max_concurrency)) || '.',
      'Total limit: ' || COALESCE(CAST(q.total AS text), 'none') || ' → ' || a.total || '.',
      'Runs already executing are not stopped. If more are running than a new limit allows, no new run starts until enough of them finish.',
      CASE WHEN a.per_key = 0 THEN 'With a per-key limit of 0 no run starts.' END,
      format('The limits set in code (per-key %s, total %s) are kept: deploys do not replace the override, and reset_queue_concurrency restores them.', COALESCE(CAST(q.concurrency_limit AS text), 'none'), COALESCE(CAST(q.total_limit AS text), 'none')))
    WHEN 'reset' THEN concat_ws(E'\n', format('Remove the concurrency override of %s.', q.shown),
      CASE WHEN q.limit_overridden_at IS NOT NULL THEN format('Per-key limit: %s → %s, the limit set in code.', q.per_key, COALESCE(CAST(q.concurrency_limit AS text), 'none')) END,
      CASE WHEN q.total_overridden_at IS NOT NULL THEN format('Total limit: %s → %s, the limit set in code.', q.total, COALESCE(CAST(q.total_limit AS text), 'none')) END,
      'Runs already executing are not stopped.') END,
    CASE WHEN a.action IN ('override', 'reset') AND q.paused THEN 'It is paused, so nothing starts until it is resumed.' END,
    CASE WHEN a.action IN ('resume', 'override', 'reset') AND e.paused THEN 'The environment is paused, so nothing starts until it is resumed as well.' END) AS note,
  -- The same change as the concurrency page asks for.
  json_strip_nulls(json_build_object('action', CASE a.action WHEN 'reset' THEN 'queue-remove-override' ELSE 'queue-' || a.action END, 'friendlyId', q.id, 'mode', CASE WHEN a.percent IS NULL THEN 'bounds' ELSE 'percent' END,
    'perKeyLimit', CAST(a.per_key AS text), 'totalLimit', CAST(a.total AS text), 'percent', CAST(a.percent AS text))) AS change
FROM asked a LEFT JOIN here e ON true LEFT JOIN q ON true
