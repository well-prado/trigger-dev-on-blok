-- What the panel of a span shows: a run, when the span is its own or stands for one that answered from its cache (`linked`), else
-- the span, the ones above it, the waitpoint or prompt it is about and the runs it started. No row: it is not of this run's trace.
WITH RECURSIVE here AS (
  SELECT * FROM runs WHERE id = :id AND environment_id = :environmentId
), shown AS (
  (SELECT r.id FROM runs r JOIN here ON r.environment_id = here.environment_id AND r.trace_id = here.trace_id WHERE COALESCE(:linked, '') = '' AND r.span_id = :spanId LIMIT 1)
  UNION ALL
  SELECT r.id FROM runs r JOIN here ON r.environment_id = here.environment_id WHERE r.id = NULLIF(:linked, '')
), up AS (
  SELECT CAST(:spanId AS text) AS span_id, 0 AS level
  UNION ALL
  SELECT (SELECT s.parent_id FROM here, trace_spans s WHERE s.environment_id = here.environment_id AND s.trace_id = here.trace_id AND s.span_id = up.span_id AND s.parent_id IS NOT NULL LIMIT 1), up.level + 1
  FROM up WHERE up.span_id IS NOT NULL AND up.level < 64
), found AS (
  -- OFFSET 0 keeps this one lookup for each span: without it the view is made for every run there is, before the join.
  SELECT up.level, t.s FROM here, up, LATERAL (SELECT s FROM trace_spans s WHERE s.environment_id = here.environment_id AND s.trace_id = here.trace_id AND s.span_id = up.span_id OFFSET 0) t WHERE NOT EXISTS (SELECT FROM shown)
)
SELECT COALESCE(:store = 'clickhouse', false) AS "alertsEnabled", CASE WHEN r.id IS NOT NULL THEN 'run' ELSE 'span' END AS type, CASE WHEN r.id IS NOT NULL THEN run_shown(CAST(r AS runs), COALESCE(:linked, '') <> '') END AS run, CAST(run_context(CAST(r AS runs)) AS text) AS context,
  CASE WHEN r.id IS NOT NULL THEN run_wait_facts(CAST(r AS runs)) END AS "waitFacts", CASE WHEN r.id IS NOT NULL THEN run_waiting(CAST(r AS runs)) END AS waiting,
  json_build_object('id', e.id, 'projectId', e.project_id, 'organizationId', e.organization_id) AS environment, r.queue,
  CASE WHEN r.id IS NOT NULL AND :store = 'clickhouse' THEN (SELECT json_build_object('queueFriendlyId', q.id, 'queueName', r.queue, 'paused', COALESCE(q.paused, false), 'waiting', NULL) FROM (SELECT) one LEFT JOIN queues q ON q.environment_id = e.id AND q.name = r.queue) END AS "queueMetrics",
  CASE WHEN run_version(CAST(r AS runs)) IS NOT NULL THEN current_version(e) END AS "currentVersion",
  (SELECT CAST(json_agg(span_message(f.s) ORDER BY f.level DESC, (f.s).started_ns, (f.s).kind = 'UNSPECIFIED') AS text) FROM found f) AS spans,
  (SELECT waitpoint_shown(w, :origin) FROM waitpoints w WHERE w.environment_id = e.id AND w.id = (SELECT (f.s).properties ->> '$entity.id' FROM found f WHERE f.level = 0 AND (f.s).properties ->> '$entity.type' = 'waitpoint' LIMIT 1)) AS waitpoint,
  (SELECT json_build_object('version', v.version, 'model', v.model, 'template', v.text) FROM found f JOIN prompts p ON p.environment_id = e.id AND p.slug = (f.s).properties ->> 'ai.telemetry.metadata.prompt.slug'
    JOIN prompt_versions v ON v.prompt_id = p.id AND CAST(v.version AS text) = (f.s).properties ->> 'ai.telemetry.metadata.prompt.version' WHERE f.level = 0 LIMIT 1) AS prompt,
  COALESCE((SELECT json_agg(json_build_object('friendlyId', c.id, 'taskIdentifier', c.task, 'spanId', c.span_id, 'createdAt', iso(c.created_at), 'status', run_status(CAST(c AS runs))) ORDER BY c.created_at)
    FROM (SELECT t.* FROM runs t WHERE t.parent_span_id = :spanId AND t.environment_id = e.id AND r.id IS NULL ORDER BY t.created_at LIMIT 100) c), '[]') AS "triggeredRuns"
FROM here JOIN environments e ON e.id = here.environment_id LEFT JOIN (SELECT t.* FROM runs t JOIN shown USING (id)) r ON true
WHERE r.id IS NOT NULL OR EXISTS (SELECT FROM found WHERE level = 0)
