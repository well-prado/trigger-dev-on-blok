-- A batch, and how many of its runs failed or were canceled.
SELECT json_build_object('batch', batch_shown(b, :userId), 'childRuns', (SELECT json_build_object('failed', count(*) FILTER (WHERE is_failed(CAST(r AS runs))), 'canceled', count(*) FILTER (WHERE r.status = 'CANCELED')) FROM runs r WHERE r.batch_id = b.id)) AS page
FROM batches b WHERE b.id = :id AND b.environment_id = :environmentId
