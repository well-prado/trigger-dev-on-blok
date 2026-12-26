-- A batch as the first version of the API shows it, with how many runs it made. One bad item makes a failed run, so none is missing.
SELECT CAST(json_strip_nulls(json_build_object('id', b.id, 'status', b.status, 'idempotencyKey', b.idempotency_key,
    'createdAt', iso(b.created_at), 'updatedAt', iso(b.updated_at),
    'runCount', b.run_count, 'runs', COALESCE(i.runs, '[]'),
    'successfulRunCount', json_array_length(i.runs), 'failedRunCount', CASE WHEN b.sealed_at IS NOT NULL THEN 0 END)) AS text) AS batch
FROM batches b
LEFT JOIN LATERAL (
  SELECT json_agg(run_id ORDER BY index) AS runs FROM batch_items WHERE batch_id = b.id AND b.sealed_at IS NOT NULL
) i ON true
WHERE b.id = :id AND b.environment_id = :environmentId
