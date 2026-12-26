-- The page of an agent. `goesTo` is where a task of another kind, or of an older version, is shown.
SELECT CASE WHEN f.is_agent THEN agent_page(e, :agent, CAST(:asked AS jsonb), :userId) END AS page, CASE WHEN NOT f.is_agent THEN task_path(e.id, :agent) END AS "goesTo"
FROM environments e CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM worker_tasks t WHERE t.worker_id = current_worker(e.id) AND t.task = :agent AND trigger_source(t.trigger_source) = 'AGENT') AS is_agent) f WHERE e.id = :environmentId
