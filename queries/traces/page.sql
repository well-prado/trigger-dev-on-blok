-- One page of the trace of a run: the rows after a place, a place being a start and a span. All rows of the last span come, so
-- the next page starts at another one. `next` is that place, when more come after it.
SELECT r.parent_id IS NOT NULL OR r.parent_span_id IS NOT NULL AS "isChild", page.spans, CASE WHEN EXISTS (
  SELECT FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id AND (s.started_ns, s.span_id COLLATE "C") > ((page.last).started_ns, (page.last).span_id)
) THEN json_build_object('t', CAST((page.last).started_ns AS text), 's', (page.last).span_id) END AS next
FROM runs r CROSS JOIN LATERAL (
  SELECT CAST(json_agg(span_message(t) ORDER BY (t).started_ns, (t).span_id COLLATE "C", (t).kind = 'UNSPECIFIED') AS text) AS spans, (array_agg(t ORDER BY (t).started_ns DESC, (t).span_id COLLATE "C" DESC))[1] AS last FROM (
    SELECT s AS t FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id
      AND (CAST(:startedNs AS bigint) IS NULL OR (s.started_ns, s.span_id COLLATE "C") > (CAST(:startedNs AS bigint), CAST(:spanId AS text)))
    ORDER BY s.started_ns, s.span_id COLLATE "C" FETCH FIRST CAST(:size AS integer) ROWS WITH TIES) wanted
) page
WHERE r.id = :id AND r.environment_id = :environmentId
