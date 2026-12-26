-- A task of the current version with the addresses whose events it gets. No row when there is none like that.
SELECT json_build_object('taskId', t.task, 'filePath', t.file_path, 'exportName', t.export_name, 'description', t.description, 'createdAt', iso(w.created_at), 'endpoints', COALESCE((
  SELECT json_agg(json_build_object('id', e.id, 'declaredId', e.declared_id, 'source', e.source, 'status', CASE WHEN e.turned_off_at IS NOT NULL THEN 'DISABLED' ELSE webhook_status(e) END,
    'filter', (SELECT filter_shown(x ->> 'filter') FROM json_array_elements(e.targets) x WHERE x ->> 'type' = 'task' AND x ->> 'taskId' = t.task LIMIT 1)) ORDER BY e.declared_id)
  FROM webhooks_of_task(w.environment_id, t.task) e), '[]')) AS task
FROM workers w JOIN worker_tasks t ON t.worker_id = w.id WHERE w.id = current_worker(:environmentId) AND t.task = :task
