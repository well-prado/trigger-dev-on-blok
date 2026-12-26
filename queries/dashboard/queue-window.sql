-- The time a question about a queue is about, and the environment it is asked in.
SELECT w."from", w."to", json_build_object('id', e.id, 'projectId', e.project_id, 'organizationId', e.organization_id) AS environment, COALESCE(CAST(CAST(:asked AS jsonb) ->> 'page' AS integer), 1) AS page
FROM environments e CROSS JOIN LATERAL queue_window(CAST(:asked AS jsonb), NULL) w WHERE e.id = :environmentId
