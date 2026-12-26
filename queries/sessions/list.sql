-- One page of the sessions of an environment, newest first. A cursor is the id at the edge of the page before, without its
-- prefix. `asked` is the query of the request, whose names have brackets.
WITH asked AS (
  SELECT CAST(q ->> 'page[size]' AS integer) AS size, 'session_' || COALESCE(q ->> 'page[after]', q ->> 'page[before]') AS edge, q ->> 'page[before]' IS NOT NULL AS backward, q,
    COALESCE(GREATEST(now() - read_period(q ->> 'filter[createdAt][period]'), read_date(q ->> 'filter[createdAt][from]')), '-infinity') AS since,
    COALESCE(read_date(q ->> 'filter[createdAt][to]'), 'infinity') AS until
  FROM (SELECT CAST(:asked AS jsonb) AS q) q
), chosen AS NOT MATERIALIZED (
  SELECT s.id FROM sessions s CROSS JOIN asked a
  WHERE s.environment_id = :environmentId
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN s.created_at BETWEEN a.since AND a.until AND (a.q -> 'filter[type]' IS NULL OR s.type = a.q ->> 'filter[type]') AND (a.q -> 'filter[tags]' IS NULL OR a.q ->> 'filter[tags]' = ANY (s.tags))
    AND (a.q -> 'filter[taskIdentifier]' IS NULL OR s.task = a.q ->> 'filter[taskIdentifier]') AND (a.q -> 'filter[externalId]' IS NULL OR s.external_id = a.q ->> 'filter[externalId]')
    AND (a.q -> 'filter[status]' IS NULL OR upper(COALESCE(session_ended(s), 'active')) = a.q ->> 'filter[status]') THEN true ELSE false END
), items AS (
  -- In the order of the index: numbering what was chosen before cutting it would read all there is.
  SELECT id, row_number() OVER () AS place FROM (
    SELECT id FROM chosen WHERE NOT (SELECT backward FROM asked) AND id COLLATE "C" < COALESCE((SELECT edge FROM asked), '~') ORDER BY id COLLATE "C" DESC LIMIT (SELECT size FROM asked) + 1) newer
  UNION ALL
  SELECT id, row_number() OVER () FROM (
    SELECT id FROM chosen WHERE (SELECT backward FROM asked) AND id COLLATE "C" > (SELECT edge FROM asked) ORDER BY id COLLATE "C" LIMIT (SELECT size FROM asked) + 1) older
), page AS (
  SELECT id FROM items WHERE place <= (SELECT size FROM asked)
), ends AS (
  SELECT backward, edge, (SELECT count(*) FROM items) > size AS more, (SELECT substr(max(id COLLATE "C"), 9) FROM page) AS first, (SELECT substr(min(id COLLATE "C"), 9) FROM page) AS last FROM asked
)
SELECT (CASE WHEN (SELECT q ?& ARRAY['page[after]', 'page[before]'] FROM asked)
    THEN as_json(400, '{"error":"Query Error","details":[{"code":"custom","path":["page[before]"],"message":"Cannot pass both page[after] and page[before] on the same request"}]}')
    ELSE as_json(200, json_build_object('data', COALESCE((SELECT json_agg(session_message(s, true) ORDER BY s.id COLLATE "C" DESC) FROM page JOIN sessions s USING (id)), '[]'),
  'pagination', json_strip_nulls(json_build_object('next', CASE WHEN more OR backward THEN last END, 'previous', CASE WHEN backward AND more OR NOT backward AND edge IS NOT NULL THEN first END)))) END).*
FROM ends
