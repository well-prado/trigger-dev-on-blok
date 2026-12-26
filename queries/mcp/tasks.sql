-- The tasks of the version that new runs of an environment get, all of them or 50 to a page. `task` asks for one of them, with the schema of its payload.
SELECT w.version, COALESCE((SELECT json_agg(CASE WHEN CAST(:task AS text) IS NULL THEN json_build_object('slug', t.task, 'filePath', t.file_path, 'exportName', t.export_name, 'description', t.description, 'triggerSource', t.trigger_source)
    ELSE json_build_object('slug', t.task, 'filePath', t.file_path, 'triggerSource', t.trigger_source, 'payloadSchema', t.payload_schema, 'queueConfig', t.queue_config) END ORDER BY t.task)
  FROM (SELECT * FROM worker_tasks t WHERE t.worker_id = w.id AND (CAST(:task AS text) IS NULL OR t.task = :task) AND (NOT CAST(:agents AS boolean) OR trigger_source(t.trigger_source) = 'AGENT')
    ORDER BY t.task OFFSET (COALESCE(CAST(:page AS integer), 1) - 1) * 50 LIMIT CASE WHEN CAST(:page AS integer) IS NOT NULL THEN 50 END) t), '[]') AS tasks,
  (SELECT CAST(ceil(count(*) / 50.0) AS integer) FROM worker_tasks t WHERE t.worker_id = w.id) AS pages
FROM workers w WHERE w.id = current_worker(:environmentId)
