-- A run its person may see, with one span more of its trace than its file takes.
SELECT json_build_object('id', r.id, 'traceId', r.trace_id, 'task', r.task, 'url', :origin || environment_path(r.environment_id) || '/runs/' || r.id) AS run,
  (SELECT CAST(json_agg(span_message(t) ORDER BY (t).started_ns, (t).run_id) AS text)
    FROM (SELECT s FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id AND NOT s.is_partial AND s.kind <> 'UNSPECIFIED' ORDER BY s.started_ns LIMIT CAST(:most AS integer) + 1) l (t)) AS spans
FROM runs r WHERE r.id = :id AND is_of_person(r.environment_id, :userId)
