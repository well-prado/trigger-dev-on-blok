-- Seals a batch that has all its items, once: only the call that does it gets "justSealed". Every call gets the answer.
WITH sealed AS (
  UPDATE batches SET sealed_at = now(), updated_at = now() WHERE id = :id AND sealed_at IS NULL AND status = 'PENDING' AND received_count = run_count
  RETURNING id
)
SELECT EXISTS (SELECT FROM sealed) AS "justSealed", CAST(json_strip_nulls(json_build_object('id', b.id,
    'itemsAccepted', COALESCE(CAST(:accepted AS integer), 0), 'itemsDeduplicated', COALESCE(CAST(:deduplicated AS integer), 0), 'sealed', b.received_count = b.run_count AND b.status <> 'ABORTED',
    'enqueuedCount', CASE WHEN b.received_count < b.run_count THEN b.received_count END,
    'expectedCount', CASE WHEN b.received_count < b.run_count THEN b.run_count END, 'runCount', b.run_count)) AS text) AS answer
FROM batches b WHERE b.id = :id
