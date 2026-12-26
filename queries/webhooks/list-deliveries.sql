-- One page of the events that came to an environment, newest first. A cursor is the event at the edge of the page before.
-- `asked` is the query of the request, whose names have brackets.
WITH asked AS (
  SELECT CAST(COALESCE(q ->> 'page[size]', '60') AS integer) AS size, 'whd_' || COALESCE(q ->> 'page[after]', q ->> 'page[before]') AS cursor, q ->> 'page[before]' IS NOT NULL AND q ->> 'page[after]' IS NULL AS backward,
    string_to_array(NULLIF(q ->> 'filter[status]', ''), ',') AS statuses, string_to_array(NULLIF(q ->> 'filter[endpoint]', ''), ',') AS endpoints,
    COALESCE(GREATEST(now() - read_period(q ->> 'filter[period]'), read_date(q ->> 'filter[from]')), '-infinity') AS since, COALESCE(read_date(q ->> 'filter[to]'), 'infinity') AS until
  FROM (SELECT CAST(:asked AS jsonb) AS q) q
), chosen AS NOT MATERIALIZED (
  SELECT d.id FROM webhook_deliveries d CROSS JOIN asked a
  WHERE d.environment_id = :environmentId
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN d.created_at BETWEEN a.since AND a.until AND (a.statuses IS NULL OR d.status = ANY (a.statuses))
    AND (a.endpoints IS NULL OR EXISTS (SELECT FROM webhook_endpoints e WHERE e.id = d.endpoint_id AND (e.id = ANY (a.endpoints) OR e.declared_id = ANY (a.endpoints)))) THEN true ELSE false END
), items AS (
  -- In the order of the index: numbering what was chosen before cutting it would read all there is.
  SELECT id, row_number() OVER () AS place FROM (
    SELECT id FROM chosen WHERE NOT (SELECT backward FROM asked) AND ((SELECT cursor FROM asked) IS NULL OR id < (SELECT cursor FROM asked)) ORDER BY id DESC LIMIT (SELECT size FROM asked) + 1) newer
  UNION ALL
  SELECT id, row_number() OVER () FROM (
    SELECT id FROM chosen WHERE (SELECT backward FROM asked) AND id > (SELECT cursor FROM asked) ORDER BY id LIMIT (SELECT size FROM asked) + 1) older
), page AS (
  SELECT id FROM items WHERE place <= (SELECT size FROM asked)
), ends AS (
  SELECT backward, cursor, (SELECT count(*) FROM items) > size AS more, (SELECT substr(max(id), 5) FROM page) AS first, (SELECT substr(min(id), 5) FROM page) AS last FROM asked
)
SELECT json_build_object('data', COALESCE((SELECT json_agg(delivery_shown(d, true) ORDER BY d.id DESC) FROM page JOIN webhook_deliveries d USING (id)), '[]'),
  'pagination', json_strip_nulls(json_build_object('next', CASE WHEN more OR backward THEN last END, 'previous', CASE WHEN backward AND more OR NOT backward AND cursor IS NOT NULL THEN first END))) AS page
FROM ends
