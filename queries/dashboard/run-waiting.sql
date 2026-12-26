-- Why a run has not started, unless the page already shows it (`have` is the status it was drawn for).
SELECT same AND "forVersion" AS unchanged, same AND waits AND NOT "forVersion" AS "countsOnly", CASE WHEN waits AND NOT (same AND "forVersion") THEN run_wait_facts(CAST(r AS runs)) END AS facts,
  CASE WHEN waits THEN run_waiting(CAST(r AS runs)) END AS waiting, r.queue, json_build_object('id', e.id, 'projectId', e.project_id, 'organizationId', e.organization_id) AS environment
FROM runs r JOIN environments e ON e.id = r.environment_id CROSS JOIN LATERAL (SELECT run_status(CAST(r AS runs)) = COALESCE(:have, '') AS same, r.status IN ('PENDING_VERSION', 'DELAYED', 'QUEUED') AS waits, r.status = 'PENDING_VERSION' AS "forVersion") s
WHERE r.id = :id AND r.environment_id = :environmentId
