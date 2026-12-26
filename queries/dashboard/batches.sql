-- One page of the batches of an environment, newest first, with the filters of the address.
WITH q AS (
  SELECT a.asked, s.since, s.until, asked_list(asked, 'statuses') AS statuses, NULLIF(asked ->> 'id', '') AS wanted, COALESCE(asked ->> 'direction' = 'backward', false) AS backward,
    CASE WHEN asked ->> 'pageSize' ~ '^\d{1,2}$|^100$' THEN GREATEST(CAST(asked ->> 'pageSize' AS integer), 1) ELSE 25 END AS size
  FROM (SELECT CAST(:asked AS jsonb) AS asked) a, asked_since(CASE WHEN COALESCE(a.asked ->> 'period', a.asked ->> 'from', a.asked ->> 'to') IS NULL THEN a.asked || '{"period": "7d"}' ELSE a.asked END) s
), edge AS (
  SELECT c.created_at, c.id FROM q JOIN batches c ON c.id = q.asked ->> 'cursor' AND c.environment_id = :environmentId
), chosen AS NOT MATERIALIZED (
  SELECT b.id, b.created_at FROM q JOIN batches b ON b.environment_id = :environmentId
  WHERE b.created_at >= q.since
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN b.created_at <= q.until AND (q.statuses IS NULL OR b.status = ANY (q.statuses)) AND (q.wanted IS NULL OR b.id = q.wanted) THEN true ELSE false END
), items AS (
  -- In the order of the index: numbering what was chosen before cutting it would read all there is.
  SELECT id, created_at, row_number() OVER () AS place FROM (
    SELECT * FROM chosen WHERE NOT (SELECT backward FROM q) AND ((SELECT NULLIF(asked ->> 'cursor', '') FROM q) IS NULL OR (created_at, id) < (SELECT created_at, id FROM edge)) ORDER BY created_at DESC, id DESC LIMIT (SELECT size + 1 FROM q)) newer
  UNION ALL
  SELECT id, created_at, row_number() OVER () FROM (
    SELECT * FROM chosen WHERE (SELECT backward FROM q) AND ((SELECT NULLIF(asked ->> 'cursor', '') FROM q) IS NULL OR (created_at, id) > (SELECT created_at, id FROM edge)) ORDER BY created_at, id LIMIT (SELECT size + 1 FROM q)) older
), page AS (
  SELECT * FROM items WHERE place <= (SELECT size FROM q)
)
SELECT json_build_object('batches', COALESCE((SELECT json_agg(CAST(batch_shown(CAST(b AS batches), :userId) AS jsonb) - '{isV2,completedAt,processingStartedAt,processingCompletedAt,successfulRunCount,failedRunCount,idempotencyKey,errors}' ORDER BY b.created_at DESC, b.id DESC) FROM page JOIN batches b USING (id)), '[]'),
  'pagination', cursors(q.asked, (SELECT count(*) FROM items), q.size, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1), (SELECT id FROM page ORDER BY created_at, id LIMIT 1)),
  'filters', json_build_object('friendlyId', q.wanted, 'statuses', COALESCE(q.statuses, '{}')), 'hasFilters', q.statuses IS NOT NULL OR q.wanted IS NOT NULL OR COALESCE(q.asked ->> 'period', q.asked ->> 'from', q.asked ->> 'to') IS NOT NULL,
  'hasAnyBatches', EXISTS (SELECT 1 FROM batches WHERE environment_id = :environmentId)) AS page FROM q
