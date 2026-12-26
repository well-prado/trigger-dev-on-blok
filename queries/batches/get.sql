-- A batch as the API shows it. Its runs appear once all its items are here.
SELECT CAST(json_strip_nulls(json_build_object('id', b.id, 'status', b.status, 'idempotencyKey', b.idempotency_key,
    'createdAt', iso(b.created_at), 'updatedAt', iso(b.updated_at),
    'processingCompletedAt', iso(COALESCE(b.sealed_at, CASE b.status WHEN 'ABORTED' THEN b.updated_at END)), 'runCount', b.run_count, 'runs', COALESCE(i.runs, '[]'),
    'processing', json_build_object('completedAt', iso(COALESCE(b.sealed_at, CASE b.status WHEN 'ABORTED' THEN b.updated_at END)), 'errors', json_build_array()))) AS text) AS batch
FROM batches b
LEFT JOIN LATERAL (
  SELECT json_agg(run_id ORDER BY index) AS runs FROM batch_items WHERE batch_id = b.id AND b.sealed_at IS NOT NULL
) i ON true
WHERE b.id = :id AND b.environment_id = :environmentId
