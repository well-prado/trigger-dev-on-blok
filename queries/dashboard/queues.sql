-- One page of the queues and named limits of an environment, with how full it is: the busiest first when they were measured (`ranked`), else by name.
WITH q AS (
  SELECT GREATEST(CASE WHEN asked ->> 'page' ~ '^\d{1,6}$' THEN CAST(asked ->> 'page' AS integer) END, 1) AS page, NULLIF(trim(asked ->> 'query'), '') AS typed, COALESCE(asked ->> 'showArchived' = 'true', false) AS archived, CAST(:ranked AS json) AS ranked FROM (SELECT CAST(:asked AS jsonb) AS asked) a
), found AS (
  SELECT u.id, u.name, row_number() OVER (ORDER BY m.place, regexp_replace(u.name, '^(task|limit)/', ''), u.name) AS place FROM q, queues u LEFT JOIN dashboard_queues d ON d.queue_id = u.id LEFT JOIN json_array_elements_text(q.ranked) WITH ORDINALITY m (name, place) ON m.name = u.name
  WHERE u.environment_id = :environmentId AND (u.name NOT LIKE 'limit/%' OR is_listed_limit(CAST(u AS queues))) AND (q.typed IS NULL OR strpos(lower(u.name), lower(q.typed)) > 0) AND (q.archived OR d.archived_at IS NULL)
), sizes AS (
  SELECT count(f.id) AS count, json_agg(f.name ORDER BY f.place) FILTER (WHERE f.place > (q.page - 1) * 25 AND f.place <= q.page * 25) AS names FROM q LEFT JOIN found f ON true GROUP BY q.page
)
SELECT jsonb_build_object('queues', COALESCE((SELECT jsonb_agg(queue_row(CAST(u AS queues)) ORDER BY f.place) FROM found f JOIN queues u USING (id) WHERE f.place > (q.page - 1) * 25 AND f.place <= q.page * 25), '[]'),
  'pagination', CASE WHEN q.typed IS NULL OR q.ranked IS NOT NULL THEN jsonb_build_object('mode', 'unfiltered', 'currentPage', q.page, 'totalPages', CASE WHEN q.ranked IS NULL THEN ceil(s.count / 25.0) ELSE GREATEST(1, ceil(s.count / 25.0)) END, 'count', s.count) ELSE jsonb_build_object('mode', 'filtered', 'currentPage', q.page, 'hasMore', s.count > q.page * 25) END,
  'totalQueues', CASE WHEN q.typed IS NULL OR q.ranked IS NOT NULL THEN s.count END, 'hasFilters', q.typed IS NOT NULL,
  'activeArchivedQueues', COALESCE((SELECT jsonb_agg(queue_row(CAST(u AS queues))) FROM dashboard_queues d JOIN queues u ON u.id = d.queue_id AND u.environment_id = e.id
    WHERE d.archived_at IS NOT NULL AND EXISTS (SELECT 1 FROM runs r WHERE r.environment_id = e.id AND r.queue = u.name AND r.finished_at IS NULL)), '[]'),
  'environment', jsonb_build_object('running', h.running, 'queued', h.queued, 'concurrencyLimit', e.max_concurrency, 'burstFactor', e.burst_factor, 'runsEnabled', true, 'queueSizeLimit', NULL),
  'autoReloadPollIntervalMs', 5000, 'queueMetricsUiEnabled', COALESCE(:store = 'clickhouse', false), 'defaultPeriod', COALESCE(queue_period(:period), '1h'), 'maxPeriodDays', 30, 'canWriteTasks', true, 'alertsEnabled', COALESCE(:store = 'clickhouse', false),
  'allocation', CASE WHEN :store = 'clickhouse' THEN (SELECT jsonb_build_object('totalQueues', count(*), 'allocated', COALESCE(sum(LEAST(n, e.max_concurrency)), 0), 'unlimitedCount', count(*) FILTER (WHERE n IS NULL))
    FROM (SELECT COALESCE(u.limit_override, u.concurrency_limit) AS n FROM queues u LEFT JOIN dashboard_queues d ON d.queue_id = u.id WHERE u.environment_id = e.id AND d.archived_at IS NULL) a) END) AS page,
  COALESCE(s.names, '[]') AS names, w."from", w."to"
FROM environments e CROSS JOIN q CROSS JOIN sizes s CROSS JOIN LATERAL queue_window(CAST(:asked AS jsonb), :period) w
CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE r.status IN ('EXECUTING', 'DEQUEUED')) AS running, count(*) FILTER (WHERE r.status IN ('QUEUED', 'PENDING_VERSION')) AS queued FROM runs r WHERE r.environment_id = e.id AND r.finished_at IS NULL) h
WHERE e.id = :environmentId
