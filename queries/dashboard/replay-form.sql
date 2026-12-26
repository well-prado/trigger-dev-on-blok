-- What the replay window starts with: how a run was started, and what the environment it goes to offers.
SELECT r.concurrency_key AS "concurrencyKey", r.max_attempts AS "maxAttempts", r.max_duration_seconds AS "maxDurationSeconds", r.machine AS "machinePreset",
  CASE WHEN e.type <> 'DEVELOPMENT' THEN r.region END AS region, project_regions(e.project_id) AS regions, r.ttl_seconds AS "ttlSeconds", r.idempotency_key AS "idempotencyKey", r.tags AS "runTags",
  r.payload, r.payload_type AS "payloadType", r.buffer, r.queue, r.metadata, r.metadata_type AS "metadataType",
  (SELECT CAST(queue_shown(q.name) AS jsonb) || jsonb_build_object('id', q.id, 'paused', q.paused) FROM worker_tasks t JOIN queues q ON q.environment_id = e.id AND q.name = COALESCE(t.queue, 'task/' || t.task)
    WHERE t.worker_id = current_worker(e.id) AND t.task = r.task LIMIT 1) AS "defaultTaskQueue",
  COALESCE((SELECT json_agg(v.version ORDER BY v.created_at DESC) FROM (SELECT w.version, w.created_at FROM workers w JOIN worker_tasks t ON t.worker_id = w.id AND t.task = r.task WHERE w.environment_id = e.id ORDER BY w.created_at DESC LIMIT 20) v), '[]') AS "latestVersions",
  current_version(e) AS "currentVersion", e.type = 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM worker_tasks t WHERE t.worker_id = current_worker(e.id) AND t.task = r.task) AS "taskInCurrentVersion",
  e.type = 'DEVELOPMENT' AS "disableVersionSelection", environment_choice(e, :userId) AS environment, environment_choices(e.project_id, :userId) AS environments, r.environment_id AS "environmentId"
FROM runs r JOIN environments o ON o.id = r.environment_id JOIN environments e ON e.id = COALESCE((SELECT c.id FROM environments c WHERE c.id = :to AND c.project_id = o.project_id), o.id) WHERE r.id = :id
