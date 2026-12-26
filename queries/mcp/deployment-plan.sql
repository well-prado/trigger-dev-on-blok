-- What a change of the current deployment does, or stopping one, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action), e AS (SELECT * FROM environments WHERE id = :environmentId),
d AS (SELECT d.*, format('%s (%s%s)', d.version, d.short_code, ', commit ' || left(d.git ->> 'commitSha', 7)) AS shown FROM deployments d WHERE d.environment_id = :environmentId AND d.short_code = :shortCode),
now AS (SELECT d.version, format('%s (%s)', d.version, d.short_code) AS shown FROM e JOIN deployments d ON d.environment_id = e.id AND d.worker_id = e.current_worker_id ORDER BY d.created_at DESC LIMIT 1),
gone AS (SELECT string_agg(CASE t.task WHEN '' THEN 'the environment''s at ' ELSE 'task ' || to_json(t.task) || ' at ' END || t.version, ', ' ORDER BY t.task) AS list FROM skew_thresholds t CROSS JOIN d WHERE t.environment_id = :environmentId AND version_order(t.version) > version_order(d.version))
SELECT CASE WHEN e.type = 'DEVELOPMENT' THEN 'Pass environment: staging, prod or preview'
    WHEN e.type = 'PREVIEW' AND e.parent_id IS NULL THEN 'Deployments in preview belong to preview branches. Pass branch with the preview branch name'
    WHEN d.id IS NULL THEN 'Deployment not found. Use list_deploys to see the deployments in this environment'
    WHEN a.action = 'cancel' THEN CASE WHEN d.ended_at IS NOT NULL THEN format('Deployment %s is already %s and cannot be canceled', d.shown, d.status) END
    WHEN d.status <> 'DEPLOYED' THEN format('Deployment %s is %s, and only a DEPLOYED deployment can become current', d.shown, d.status)
    WHEN d.worker_id IS NULL THEN format('Deployment %s is not associated with a worker', d.shown)
    WHEN d.version = now.version THEN format('Deployment %s is already the current deployment', d.shown)
    WHEN a.action = 'promote' AND version_order(now.version) > version_order(d.version) THEN format('Deployment %s is older than the current deployment, so it cannot be promoted. Use rollback_deployment to make an older deployment current', d.shown)
    WHEN a.action = 'rollback' AND version_order(now.version) < version_order(d.version) THEN format('Deployment %s is newer than the current deployment, so it cannot be rolled back to. Use promote_deployment to make a newer deployment current', d.shown) END AS problem,
  CASE a.action WHEN 'cancel' THEN format(E'Cancel deployment %s.\nIt never becomes the current deployment, and this cannot be undone. The current deployment and existing runs are not changed.', d.shown)
    ELSE concat_ws(E'\n', format('%s deployment %s: it becomes the current deployment.', CASE a.action WHEN 'promote' THEN 'Promote' ELSE 'Roll back to' END, d.shown), COALESCE(format('It replaces %s.', now.shown), 'The environment has no current deployment now.'),
      'New runs, and queued runs not locked to a version, run on this version; runs that already started keep the one they started on.',
      'Schedules and webhook endpoints declared in code become those of this version. Those made in the dashboard or with the SDK are not changed.',
      format('It removes the skew protection thresholds above this version: %s.', gone.list)) END AS note
FROM asked a LEFT JOIN e ON true LEFT JOIN d ON true LEFT JOIN now ON true LEFT JOIN gone ON true
