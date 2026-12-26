-- One page of the waitpoint tokens of an environment, newest first, with the filters of the address.
WITH q AS (
  SELECT a.asked, s.since, s.until, asked ->> 'direction' = 'backward' AS backward, asked_list(asked, 'statuses') AS statuses, asked_list(asked, 'tags') AS tags,
    NULLIF(asked ->> 'id', '') AS id, NULLIF(asked ->> 'idempotencyKey', '') AS key
  FROM (SELECT CAST(:asked AS jsonb) AS asked) a CROSS JOIN LATERAL asked_since(a.asked) s
), edge AS (
  SELECT c.created_at, c.id FROM q JOIN waitpoints c ON c.id = q.asked ->> 'cursor' AND c.environment_id = :environmentId
), chosen AS NOT MATERIALIZED (
  SELECT w.id, w.created_at FROM waitpoints w CROSS JOIN q
  WHERE w.environment_id = :environmentId AND w.type = 'MANUAL' AND w.stream IS NULL AND w.created_at >= q.since
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN w.created_at <= q.until AND (q.statuses IS NULL OR token_status(w) = ANY (q.statuses)) AND (q.tags IS NULL OR w.tags && q.tags)
    AND (q.id IS NULL OR w.id = q.id) AND (q.key IS NULL OR w.idempotency_key = q.key) THEN true ELSE false END
), items AS (
  -- In the order of the index: numbering what was chosen before cutting it would read all there is.
  SELECT id, created_at, row_number() OVER () AS place FROM (
    SELECT * FROM chosen WHERE (SELECT backward FROM q) IS NOT true AND (NOT EXISTS (SELECT FROM edge) OR (created_at, id) < (SELECT created_at, id FROM edge)) ORDER BY created_at DESC, id DESC LIMIT 26) newer
  UNION ALL
  SELECT id, created_at, row_number() OVER () FROM (
    SELECT * FROM chosen WHERE (SELECT backward FROM q) AND (NOT EXISTS (SELECT FROM edge) OR (created_at, id) > (SELECT created_at, id FROM edge)) ORDER BY created_at, id LIMIT 26) older
), page AS (
  SELECT * FROM items WHERE place <= 25
)
SELECT json_build_object('success', true,
  'tokens', COALESCE((SELECT json_agg(token_listed(w, :origin, '["admin"]') ORDER BY w.created_at DESC, w.id DESC) FROM page JOIN waitpoints w USING (id)), '[]'),
  'pagination', cursors(asked, (SELECT count(*) FROM items), 25, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1), (SELECT id FROM page ORDER BY created_at, id LIMIT 1)),
  'hasFilters', q.id IS NOT NULL OR q.statuses IS NOT NULL OR q.key IS NOT NULL OR q.tags IS NOT NULL OR q.since > '-infinity' OR q.until < 'infinity',
  'hasAnyTokens', EXISTS (SELECT 1 FROM waitpoints w WHERE w.environment_id = :environmentId AND w.type = 'MANUAL' AND w.stream IS NULL),
  'filters', json_build_object('id', q.id, 'statuses', q.statuses, 'tags', q.tags, 'idempotencyKey', q.key, 'period', asked ->> 'period',
    'from', milliseconds(read_date(asked ->> 'from')), 'to', milliseconds(read_date(asked ->> 'to')), 'cursor', asked ->> 'cursor', 'direction', COALESCE(asked ->> 'direction', 'forward'))
) AS page
FROM q
