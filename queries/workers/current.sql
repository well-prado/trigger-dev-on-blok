-- The version new runs of an environment get, with its tasks. In development it is the newest, whatever it is called.
SELECT json_build_object('worker', json_build_object('id', w.id, 'version', w.version, 'engine', 'V2', 'sdkVersion', w.sdk_version, 'cliVersion', w.cli_version,
    'tasks', (SELECT COALESCE(json_agg(json_build_object('id', 'task_' || md5(w.id || ':' || t.task), 'slug', t.task, 'filePath', t.file_path, 'triggerSource', t.trigger_source,
      'createdAt', iso(w.created_at), 'payloadSchema', t.payload_schema, 'queueConfig', t.queue_config) ORDER BY t.task), '[]') FROM worker_tasks t WHERE t.worker_id = w.id)),
  'urls', json_build_object('runs', CAST(:appUrl AS text) || '/orgs/' || o.slug || '/projects/' || p.slug || '/env/' || e.slug || '/runs?versions=' || w.version)) AS answer
FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = e.organization_id JOIN workers w ON w.id = e.current_worker_id
WHERE e.id = :environmentId AND (e.type = 'DEVELOPMENT' OR :label = 'current')
