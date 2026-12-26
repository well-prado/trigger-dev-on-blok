-- Keeps the items not seen yet, and says how many were new. Two calls at once count one after the other, because each
-- waits for the batch's row. A sealed batch has them all.
WITH added AS (
  INSERT INTO batch_items (batch_id, index, item)
  SELECT :id, CAST(value ->> 'index' AS integer), value FROM jsonb_array_elements(CAST(:items AS jsonb))
  ORDER BY 2
  ON CONFLICT DO NOTHING
  RETURNING index
), counted AS (
  UPDATE batches b SET received_count = b.received_count + n.accepted, updated_at = now()
  FROM (SELECT CAST(count(*) AS integer) AS accepted FROM added) n
  WHERE b.id = :id AND b.sealed_at IS NULL AND b.status = 'PENDING'
  RETURNING n.accepted
)
SELECT COALESCE(c.accepted, 0) AS accepted, COALESCE(CAST(:count AS integer) - c.accepted, 0) AS deduplicated
FROM (VALUES (1)) one (n) LEFT JOIN counted c ON true
