-- What a run did, one row for each span that ended and each log, with the notes of whoever used it again from another trace.
SELECT (
  SELECT CAST(COALESCE(json_agg(span_message(t) ORDER BY (t).started_ns, (t).run_id), '[]') AS text) FROM (
    SELECT s FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id AND s.run_id = r.id AND NOT s.is_partial AND s.kind <> 'UNSPECIFIED'
    UNION ALL
    SELECT t.s FROM run_events e CROSS JOIN LATERAL (SELECT s FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = e.trace_id AND s.span_id = e.span_id OFFSET 0) t
    WHERE e.run_id = r.id AND e.environment_id = r.environment_id AND e.trace_id <> r.trace_id AND e.waits_for IS NULL
  ) l (t)
) AS spans
FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
