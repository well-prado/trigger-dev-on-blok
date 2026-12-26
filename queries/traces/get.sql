-- The whole trace a run is in, because what ended the runs above it also ends the spans it left open.
SELECT r.trace_id AS "traceId", r.span_id AS "spanId", r.parent_id IS NOT NULL OR r.parent_span_id IS NOT NULL AS "isChild", (
  SELECT CAST(json_agg(span_message(t) ORDER BY (t).started_ns, (t).kind = 'UNSPECIFIED', (t).run_id) AS text)
  FROM (SELECT s FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id ORDER BY s.started_ns LIMIT 10000) l (t)
) AS spans
FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
