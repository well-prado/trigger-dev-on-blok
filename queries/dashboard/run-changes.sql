-- One event when a run or a span of its trace changed since `seen`, for the page that shows it.
SELECT CASE WHEN m.mark IS DISTINCT FROM :seen THEN json_build_array(json_build_object('id', m.mark, 'event', 'message', 'data', iso(now()))) ELSE '[]' END AS events, m.ended, m.mark FROM (
  SELECT r.finished_at < now() - interval '10 seconds' AS ended, concat_ws('.', milliseconds(r.updated_at),
    (SELECT concat_ws('.', count(*), sum(e.duration_ns), max(e.started_ns), count(*) FILTER (WHERE e.is_partial)) FROM run_events e WHERE e.environment_id = r.environment_id AND e.trace_id = r.trace_id),
    (SELECT concat_ws('.', count(*), milliseconds(max(o.updated_at))) FROM runs o WHERE o.environment_id = r.environment_id AND o.trace_id = r.trace_id)) AS mark
  FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId) m
