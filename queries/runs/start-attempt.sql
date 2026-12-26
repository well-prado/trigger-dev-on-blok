-- The next attempt of a run starts, if the run is still where its worker saw it.
UPDATE runs r SET snapshot_id = DEFAULT, execution_status = 'EXECUTING', note = 'Attempt created, starting execution', attempt = r.attempt + 1, is_warm_start = COALESCE(CAST(:isWarmStart AS boolean), false)
FROM workers w, worker_tasks t, environments e
JOIN projects p ON p.id = e.project_id
JOIN organizations o ON o.id = e.organization_id
WHERE r.id = :id AND r.snapshot_id = :snapshotId AND r.environment_id = :environmentId AND r.execution_status IN ('PENDING_EXECUTING', 'EXECUTING')
  AND w.id = r.worker_id AND t.worker_id = w.id AND t.task = r.task AND e.id = r.environment_id
RETURNING run_message(r) AS run, snapshot_message(r) AS snapshot, present_members(json_build_object(
  'attempt', json_build_object('number', r.attempt, 'startedAt', iso(r.updated_at), 'id', 'deprecated', 'backgroundWorkerId', 'deprecated', 'backgroundWorkerTaskId', 'deprecated', 'status', 'deprecated'),
  'run', present_members(json_build_object('id', r.id, 'payload', COALESCE(r.payload, ''), 'payloadType', r.payload_type, 'metadata', shown_value(r.metadata, r.metadata_type),
    'createdAt', iso(r.created_at), 'tags', r.tags, 'isTest', r.is_test, 'isReplay', r.replayed_from IS NOT NULL, 'startedAt', iso(r.started_at),
    'idempotencyKey', COALESCE(r.idempotency_options ->> 'key', r.idempotency_key), 'idempotencyKeyScope', r.idempotency_options ->> 'scope', 'maxAttempts', r.max_attempts, 'version', w.version, 'maxDuration', r.max_duration_seconds, 'durationMs', r.duration_ms, 'costInCents', 0, 'baseCostInCents', 0,
    'traceContext', trace_message(r), 'priority', NULLIF(r.priority_ms, 0) / 1000.0, 'parentTaskRunId', r.parent_id, 'rootTaskRunId', r.root_id, 'region', COALESCE(r.region, r.environment_id), 'realtimeStreamsVersion', 'v2')),
  'task', json_build_object('id', t.task, 'filePath', t.file_path, 'exportName', COALESCE(t.export_name, '')),
  'queue', (SELECT json_build_object('id', COALESCE(max(q.id), 'queue_unknown'), 'name', r.queue) FROM queues q WHERE q.environment_id = r.environment_id AND q.name = r.queue),
  'environment', json_build_object('id', e.id, 'slug', e.slug, 'type', e.type),
  'organization', json_build_object('id', o.id, 'name', o.title, 'slug', o.slug),
  'project', json_build_object('id', p.id, 'name', p.name, 'slug', p.slug, 'ref', p.external_ref),
  'batch', CASE WHEN r.batch_id IS NOT NULL THEN json_build_object('id', r.batch_id) END,
  'machine', machine_message(r.machine),
  'deployment', (SELECT present_members(json_build_object('id', d.id, 'shortCode', d.short_code, 'version', d.version, 'runtime', d.runtime, 'runtimeVersion', d.runtime_version, 'git', d.git)) FROM deployments d WHERE d.worker_id = r.worker_id))) AS execution
