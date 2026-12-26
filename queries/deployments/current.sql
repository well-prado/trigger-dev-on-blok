-- The deployment new runs get, without the members it has no value for, as on the official server.
SELECT CAST(json_strip_nulls(json_build_object('id', d.id, 'createdAt', iso(d.created_at), 'shortCode', d.short_code, 'version', d.version, 'runtime', d.runtime,
  'runtimeVersion', d.runtime_version, 'status', d.status, 'deployedAt', iso(d.ended_at), 'git', d.git, 'externalId', d.external_id)) AS text) AS deployment
FROM environments e JOIN deployments d ON d.worker_id = e.current_worker_id
WHERE e.id = :environmentId
