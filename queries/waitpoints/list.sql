-- One page of the tokens of an environment, newest first. A cursor is the token at the edge of the page before. `asked` is the
-- query of the request, whose names have brackets.
WITH asked AS (
  SELECT CAST(q ->> 'page[size]' AS integer) AS size, 'waitpoint_' || (q ->> 'page[before]') AS before, 'waitpoint_' || (q ->> 'page[after]') AS after,
    q ->> 'page[before]' IS NOT NULL AS backward, string_to_array(q ->> 'filter[status]', ',') AS statuses, string_to_array(q ->> 'filter[tags]', ',') AS tags,
    q ->> 'filter[idempotencyKey]' AS key, COALESCE(GREATEST(now() - read_period(q ->> 'filter[createdAt][period]'), read_date(q ->> 'filter[createdAt][from]')), '-infinity') AS since,
    COALESCE(read_date(q ->> 'filter[createdAt][to]'), 'infinity') AS until
  FROM (SELECT CAST(:asked AS jsonb) AS q) q
), chosen AS NOT MATERIALIZED (
  SELECT w.id, w.created_at, a.after FROM waitpoints w CROSS JOIN asked a
  WHERE w.environment_id = :environmentId AND w.type = 'MANUAL' AND w.stream IS NULL AND w.created_at >= a.since
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN w.created_at <= a.until AND (a.statuses IS NULL OR token_status(w) = ANY (a.statuses)) AND (a.tags IS NULL OR w.tags && a.tags) AND (a.key IS NULL OR w.idempotency_key = a.key) THEN true ELSE false END
), items AS (
  -- In the order of the index: numbering what was chosen before cutting it would read every token there is.
  SELECT id, created_at, row_number() OVER () AS place FROM (
    SELECT id, created_at FROM chosen WHERE NOT (SELECT backward FROM asked) AND (after IS NULL OR (created_at, id) < (SELECT c.created_at, c.id FROM waitpoints c WHERE c.id = (SELECT after FROM asked)))
    ORDER BY created_at DESC, id DESC LIMIT (SELECT size FROM asked) + 1) newer
  UNION ALL
  SELECT id, created_at, row_number() OVER () FROM (
    SELECT id, created_at FROM chosen WHERE (SELECT backward FROM asked) AND (created_at, id) > (SELECT c.created_at, c.id FROM waitpoints c WHERE c.id = (SELECT before FROM asked))
    ORDER BY created_at, id LIMIT (SELECT size FROM asked) + 1) older
), page AS (
  SELECT id, created_at FROM items WHERE place <= (SELECT size FROM asked)
), ends AS (
  SELECT backward, after, (SELECT count(*) FROM items) > size AS more, (SELECT substr(id, 11) FROM page ORDER BY created_at DESC, id DESC LIMIT 1) AS first,
    (SELECT substr(id, 11) FROM page ORDER BY created_at, id LIMIT 1) AS last
  FROM asked
)
SELECT json_build_object('data', COALESCE((
    SELECT json_agg(token_listed(w, :origin, CAST(:scopes AS jsonb)) ORDER BY w.created_at DESC, w.id DESC) FROM page JOIN waitpoints w USING (id)
  ), '[]'), 'pagination', json_strip_nulls(json_build_object(
    'next', CASE WHEN more OR backward THEN last END, 'previous', CASE WHEN backward AND more OR NOT backward AND after IS NOT NULL THEN first END))) AS page
FROM ends
