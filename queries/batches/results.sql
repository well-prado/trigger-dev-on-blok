-- The results of a batch's finished runs, in the order of its items.
SELECT CAST(json_build_object('id', b.id, 'items', COALESCE((
    SELECT json_agg(run_result(r) ORDER BY i.index) FILTER (WHERE run_result(r) IS NOT NULL)
    FROM batch_items i JOIN runs r ON r.id = i.run_id WHERE i.batch_id = b.id), '[]')) AS text) AS results
FROM batches b WHERE b.id = :id AND b.environment_id = :environmentId
