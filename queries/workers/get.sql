-- A version of the code of an environment with its tasks; its files come deflated, in base64.
SELECT CAST(json_build_object('id', w.id, 'version', w.version, 'cliVersion', w.cli_version, 'sdkVersion', w.sdk_version, 'contentHash', w.content_hash, 'createdAt', iso(w.created_at), 'updatedAt', iso(w.created_at),
  'tasks', COALESCE((SELECT json_agg(json_build_object('id', t.task, 'exportName', COALESCE(t.export_name, '@deprecated'), 'filePath', t.file_path, 'source', t.trigger_source, 'retryConfig', t.retry, 'queueConfig', t.queue_config) ORDER BY t.task)
    FROM worker_tasks t WHERE t.worker_id = w.id), '[]'),
  'files', COALESCE((SELECT json_agg(json_build_object('id', c.id, 'filePath', c.path, 'contentHash', c.content_hash, 'contents', c.contents, 'tasks', f.tasks) ORDER BY c.path)
    FROM worker_files f JOIN code_files c ON c.id = f.file_id WHERE f.worker_id = w.id), '[]')) AS text) AS worker
FROM workers w WHERE w.environment_id = :environmentId AND w.version = :version
