-- One page of the actions of an environment, newest first. A cursor is the id of the one it starts beside.
WITH asked AS (
  SELECT COALESCE(CAST(q ->> 'page[size]' AS integer), 25) AS size, q ->> 'page[after]' AS after, q ->> 'page[before]' AS before FROM (SELECT CAST(:asked AS json) AS q) read
), beside AS (
  SELECT b.created_at, b.id FROM bulk_actions b, asked WHERE b.id = COALESCE(after, before) AND environment_id = :environmentId
), items AS (
  SELECT b AS one, b.created_at, b.id, row_number() OVER (ORDER BY CASE WHEN before IS NOT NULL THEN b.created_at END, CASE WHEN before IS NOT NULL THEN b.id END, b.created_at DESC, b.id DESC) AS place
  FROM asked CROSS JOIN bulk_actions b LEFT JOIN beside c ON true
  WHERE b.environment_id = :environmentId AND (c.id IS NULL
    OR before IS NULL AND (b.created_at, b.id) < (c.created_at, c.id)
    OR before IS NOT NULL AND (b.created_at, b.id) > (c.created_at, c.id))
  ORDER BY place LIMIT (SELECT size FROM asked) + 1
), page AS (
  SELECT * FROM items WHERE place <= (SELECT size FROM asked)
), ends AS (
  SELECT (SELECT count(*) FROM items) > (SELECT count(*) FROM page) AS more, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1) AS first, (SELECT id FROM page ORDER BY created_at, id LIMIT 1) AS last
)
SELECT json_build_object('data', COALESCE((SELECT json_agg(bulk_action_shown(one) ORDER BY created_at DESC, id DESC) FROM page), '[]'), 'pagination', json_strip_nulls(json_build_object(
  'next', CASE WHEN more OR before IS NOT NULL THEN last END,
  'previous', CASE WHEN before IS NOT NULL AND more OR before IS NULL AND after IS NOT NULL THEN first END))) AS page
FROM ends, asked
