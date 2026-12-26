-- The tasks of the version that runs now, with their runs of the last day.
SELECT json_build_object('items', COALESCE((SELECT json_agg(jsonb_build_object('kind', trigger_source(t.trigger_source), 'slug', t.task, 'filePath', t.file_path, 'triggerSource', trigger_source(t.trigger_source), 'createdAt', iso(w.created_at))
      || CASE WHEN t.trigger_source = 'AGENT' THEN jsonb_build_object('agentType', t.agent ->> 'type') ELSE '{"isSandbox": false}' END ORDER BY t.task COLLATE "und-x-icu") FROM worker_tasks t JOIN workers w ON w.id = t.worker_id WHERE t.worker_id = current_worker(e.id)), '[]'),
  'hourlyActivity', hourly_runs(e.id, current_worker(e.id)),
  'runningStates', COALESCE((SELECT json_object_agg(t.task, CASE WHEN t.trigger_source = 'AGENT' THEN json_build_object('kind', 'agent', 'running', n.running, 'suspended', n.suspended) ELSE json_build_object('kind', 'task', 'running', n.running) END)
    FROM worker_tasks t CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE r.status = 'EXECUTING') AS running, count(*) FILTER (WHERE r.status = 'WAITING') AS suspended FROM runs r WHERE r.environment_id = e.id AND r.task = t.task AND r.finished_at IS NULL) n
    WHERE t.worker_id = current_worker(e.id)), '{}'),
  'usefulLinksPreference', CASE CAST(:usefulLinks AS text) WHEN 'true' THEN true WHEN 'false' THEN false END,
  'projectInitializedAt', iso((SELECT min(w.created_at) FROM workers w JOIN environments o ON o.id = w.environment_id WHERE o.project_id = e.project_id)),
  'deploymentOnboarding', NULL, 'githubConnectAvailable', false, 'devOnboardingEnhanced', false) AS page
FROM environments e WHERE e.id = :environmentId
