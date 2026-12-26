-- Which runs an agent wants to act on, how many they are now, and what that does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:asked AS jsonb) AS said, CAST(:region AS text) AS region),
f AS (
  SELECT CASE WHEN jsonb_exists(said, 'runIds') THEN jsonb_build_object('runId', said -> 'runIds') ELSE jsonb_strip_nulls(jsonb_build_object('statuses', w -> 'status', 'tasks', w -> 'taskIdentifier', 'versions', w -> 'version', 'tags', w -> 'tag',
      'queues', w -> 'queue', 'machines', w -> 'machine', 'regions', w -> 'region', 'batchId', w -> 'batch', 'scheduleId', w -> 'schedule', 'bulkId', w -> 'bulkAction', 'errorId', w -> 'error', 'rootOnly', w -> 'rootOnly',
      'period', w -> 'period', 'from', w -> 'from', 'to', w -> 'to')) END AS filters, w
  FROM asked CROSS JOIN LATERAL (SELECT said -> 'filter' AS w) x
), p AS (
  SELECT CASE WHEN jsonb_exists(said, 'runIds') = jsonb_exists(said, 'filter') THEN 'Pass either runIds or filter, not both and not neither'
      WHEN region IS NOT NULL AND action <> 'replay' THEN 'The region argument can only be set when action is replay'
      WHEN jsonb_exists(w, 'period') AND jsonb_exists_any(w, ARRAY['from', 'to']) THEN 'Pass either period or from/to, not both'
      WHEN w ->> 'rootOnly' = 'true' AND jsonb_exists_any(w, ARRAY['batch', 'schedule']) THEN 'rootOnly cannot be combined with batch or schedule: those filters always include child runs'
      WHEN w ->> 'period' = 'all' THEN 'period is a duration like 1h, 7d or 30d' ELSE unread_filter(filters) END AS problem FROM asked CROSS JOIN f
), frozen AS (SELECT CASE WHEN p.problem IS NULL THEN jsonb_build_object('asked', frozen_filters(f.filters)) END AS filter FROM f CROSS JOIN p)
SELECT p.problem,
  concat_ws(E'\n', CASE WHEN f.w IS NULL THEN 'Every one of the run IDs given that is in this environment is taken; the others are skipped.'
      ELSE format('Every run in this environment that matches all of the filter is taken%s. The filter is checked again as each batch of runs is processed.', CASE WHEN jsonb_exists_any(f.w, ARRAY['period', 'from', 'to']) THEN '' ELSE ', of those made in the last 7 days' END) END,
    CASE a.action WHEN 'cancel' THEN 'Each run that has not finished is cancelled. Runs that already finished are left as they are.'
      ELSE 'Each run is replayed: a new run of the same task with the same payload is made for every run, and the new runs consume compute.' END) AS note,
  format('%s runs match now.', (SELECT count(*) FROM frozen CROSS JOIN LATERAL runs_of(:environmentId, frozen.filter))) AS count,
  frozen.filter
FROM asked a CROSS JOIN f CROSS JOIN p CROSS JOIN frozen
