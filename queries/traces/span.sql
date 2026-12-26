-- A span of a run or of a run under it, the spans above it, and the runs it started. No span: it is of somebody else.
WITH RECURSIVE run AS (
  SELECT id, environment_id, trace_id FROM runs WHERE id = :id AND environment_id = :environmentId
), up AS (
  SELECT CAST(:spanId AS text) AS span_id, 0 AS level
  UNION ALL
  SELECT (SELECT s.parent_id FROM run, trace_spans s WHERE s.environment_id = run.environment_id AND s.trace_id = run.trace_id AND s.span_id = up.span_id AND s.parent_id IS NOT NULL LIMIT 1), up.level + 1
  FROM up WHERE up.span_id IS NOT NULL AND up.level < 8
), found AS (
  -- OFFSET 0 keeps this one lookup for each span: without it the view is made for every run there is, before the join.
  SELECT up.level, t.s FROM run, up, LATERAL (SELECT s FROM trace_spans s WHERE s.environment_id = run.environment_id AND s.trace_id = run.trace_id AND s.span_id = up.span_id OFFSET 0) t
)
SELECT (
  SELECT CAST(json_agg(span_message(f.s) ORDER BY f.level, (f.s).started_ns, (f.s).kind = 'UNSPECIFIED') AS text) FROM found f
  WHERE EXISTS (SELECT FROM found WHERE level = 0) AND EXISTS (SELECT FROM found n WHERE n.level <= 2 AND run_is_within((n.s).run_id, run.id))
) AS spans, (
  SELECT CAST(json_agg(json_build_object('runId', c.id, 'taskIdentifier', c.task, 'status', run_message(CAST(c AS runs)) ->> 'status', 'createdAt', iso(c.created_at), 'tags', c.tags, 'batchId', c.batch_id) ORDER BY c.created_at) AS text)
  FROM (SELECT t.* FROM runs t WHERE t.parent_span_id = :spanId AND t.environment_id = run.environment_id ORDER BY t.created_at LIMIT 50) c
) AS started
FROM run
