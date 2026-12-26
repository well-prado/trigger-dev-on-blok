-- The test page: templates of runs to start again, and what its form starts with.
CREATE TABLE run_templates (
  id text PRIMARY KEY DEFAULT 'template_' || replace(CAST(gen_random_uuid() AS text), '-', ''),
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  task text NOT NULL,
  trigger_source text NOT NULL CHECK (trigger_source IN ('STANDARD', 'SCHEDULED')),
  label text NOT NULL CHECK (length(label) <= 42),
  -- The options of a trigger call, as dashboard/read-run-form@1 reads them out of the form.
  payload text,
  payload_type text NOT NULL,
  options jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_templates_by_task ON run_templates (project_id, task, created_at DESC);

CREATE FUNCTION test_tasks(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', t.worker_id || '/' || t.task, 'taskIdentifier', t.task, 'filePath', t.file_path, 'friendlyId', t.task, 'triggerSource', trigger_source(t.trigger_source)) ORDER BY t.task), '[]')
  FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND upper(t.trigger_source) NOT IN ('AGENT', 'WEBHOOK')
$$;

-- What the test page of a task shows, with payloads as they are stored: dashboard/show-test@1 prints them.
CREATE FUNCTION test_task(environment text, wanted text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('triggerSource', trigger_source(t.trigger_source),
    'queue', (SELECT CAST(queue_shown(q.name) AS jsonb) || jsonb_build_object('id', q.id, 'paused', q.paused) FROM queues q WHERE q.environment_id = e.id AND q.name = COALESCE(t.queue, 'task/' || t.task)),
    'task', json_build_object('id', t.worker_id || '/' || t.task, 'taskIdentifier', t.task, 'filePath', t.file_path, 'friendlyId', t.task),
    'runs', (SELECT COALESCE(json_agg(json_build_object('id', substr(r.id, 5), 'queue', r.queue, 'friendlyId', r.id, 'taskIdentifier', r.task, 'createdAt', iso(r.created_at), 'status', run_status(r), 'payload', r.payload, 'payloadType', r.payload_type,
        'seedMetadata', r.metadata, 'seedMetadataType', r.metadata_type, 'runtimeEnvironmentId', r.environment_id, 'concurrencyKey', r.concurrency_key, 'maxAttempts', r.max_attempts, 'maxDurationInSeconds', r.max_duration_seconds,
        'machinePreset', r.machine, 'ttl', r.ttl, 'ttlSeconds', r.ttl_seconds, 'runTags', r.tags) ORDER BY r.created_at DESC, r.id DESC), '[]')
      FROM (SELECT * FROM runs x WHERE x.environment_id = e.id AND x.task = wanted AND x.created_at > now() - interval '30 days' ORDER BY x.created_at DESC, x.id DESC LIMIT 10) r
      WHERE r.payload_type IN ('application/json', 'application/super+json')),
    'latestVersions', (SELECT COALESCE(json_agg(v.version ORDER BY v.created_at DESC), '[]') FROM (SELECT w.version, w.created_at FROM workers w WHERE w.environment_id = e.id
      AND (e.type = 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM worker_tasks x WHERE x.worker_id = w.id AND x.task = wanted)) ORDER BY w.created_at DESC LIMIT 20) v),
    'currentVersion', CASE WHEN e.type <> 'DEVELOPMENT' THEN current_version(e) END, 'taskInCurrentVersion', e.type = 'DEVELOPMENT' OR t.worker_id = current_worker(e.id),
    'disableVersionSelection', e.type = 'DEVELOPMENT', 'allowArbitraryQueues', false, 'regions', project_regions(e.project_id),
    'taskRunTemplates', (SELECT COALESCE(json_agg(json_build_object('id', m.id, 'taskSlug', m.task, 'triggerSource', m.trigger_source, 'label', m.label, 'payload', m.payload, 'payloadType', m.payload_type,
        'metadata', m.options ->> 'metadata', 'metadataType', 'application/json', 'queue', m.options -> 'queue' ->> 'name', 'concurrencyKey', m.options ->> 'concurrencyKey', 'ttlSeconds', m.options -> 'ttl', 'maxAttempts', m.options -> 'maxAttempts',
        'maxDurationSeconds', m.options -> 'maxDuration', 'machinePreset', m.options ->> 'machine', 'tags', COALESCE(m.options -> 'tags', '[]'), 'projectId', m.project_id, 'organizationId', e.organization_id, 'createdAt', iso(m.created_at), 'updatedAt', iso(m.created_at)) ORDER BY m.created_at DESC), '[]')
      FROM (SELECT * FROM run_templates x WHERE x.project_id = e.project_id AND x.task = wanted AND x.trigger_source = trigger_source(t.trigger_source) ORDER BY x.created_at DESC LIMIT 50) m))
  FROM environments e CROSS JOIN LATERAL (SELECT x.* FROM worker_tasks x JOIN workers w ON w.id = x.worker_id WHERE w.environment_id = e.id AND x.task = wanted ORDER BY x.worker_id = current_worker(e.id) DESC, w.created_at DESC LIMIT 1) t
  WHERE e.id = environment AND upper(t.trigger_source) NOT IN ('AGENT', 'WEBHOOK')
$$;
