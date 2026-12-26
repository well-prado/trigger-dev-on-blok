-- The page of a task of one kind. `goesTo` is where a task of another kind, or of an older version, is shown.
SELECT f.of_kind AS "ofKind", CASE WHEN NOT f.of_kind THEN task_path(e.id, :task) WHEN :kind = 'SCHEDULED' AND f.asked ->> 'schedule' <> '' THEN task_path(e.id, :task) || '/schedules/' || url_encoded(f.asked ->> 'schedule') END AS "goesTo",
  CASE WHEN f.of_kind THEN CAST(CAST(task_page(e, :task, f.asked) AS jsonb)
    || CASE WHEN e.type <> 'DEVELOPMENT' AND EXISTS (SELECT 1 FROM sessions s WHERE s.environment_id = e.id AND s.task = :task) THEN CAST('{"upgradeSessions": true, "canWriteDeployments": true}' AS jsonb) ELSE '{}' END
    || CASE WHEN :kind = 'BUFFERED' THEN buffered_page(e.id, :task, f.asked) ELSE '{}' END
    || CASE WHEN :store = 'clickhouse' THEN jsonb_build_object('alertsEnabled', true, 'queueMetricIds', jsonb_build_object('organizationId', e.organization_id, 'projectId', e.project_id, 'environmentId', e.id)) ELSE '{}' END AS json) END AS page, CASE WHEN f.of_kind AND :kind = 'SCHEDULED' THEN schedules_page(e, :task, f.asked, :userId) END AS schedules
FROM environments e CROSS JOIN LATERAL (
  SELECT CAST(:asked AS jsonb) AS asked, EXISTS (SELECT 1 FROM worker_tasks t WHERE t.worker_id = current_worker(e.id) AND t.task = :task AND trigger_source(t.trigger_source) = :kind) AS of_kind
) f WHERE e.id = :environmentId
