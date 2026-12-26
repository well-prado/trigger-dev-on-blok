-- What a run did, a page at a time: one row for each span that ended and each log, in order. `next` is where the next page starts.
WITH asked AS (
  SELECT r.id, r.environment_id, r.trace_id, LEAST(GREATEST(COALESCE(CAST(CAST(:size AS text) AS integer), 200), 1), 1000) AS size, CASE WHEN CAST(:cursor AS text) ~ '^\d{1,8}$' THEN CAST(:cursor AS integer) ELSE 0 END AS skipped
  FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
), listed AS (
  SELECT t.s, row_number() OVER (ORDER BY (t.s).started_ns, (t.s).span_id) AS place
  FROM asked a CROSS JOIN LATERAL (SELECT s FROM trace_spans s WHERE s.environment_id = a.environment_id AND s.trace_id = a.trace_id AND s.run_id = a.id AND NOT s.is_partial AND s.kind <> 'UNSPECIFIED' OFFSET 0) t
  ORDER BY place LIMIT (SELECT skipped + size + 1 FROM asked)
)
SELECT CAST(COALESCE(json_agg(span_message(CAST(l.s AS trace_spans)) ORDER BY l.place) FILTER (WHERE l.place > a.skipped AND l.place <= a.skipped + a.size), '[]') AS text) AS spans,
  CASE WHEN max(l.place) > a.skipped + a.size THEN CAST(a.skipped + a.size AS text) END AS next
FROM asked a LEFT JOIN listed l ON true GROUP BY a.skipped, a.size
