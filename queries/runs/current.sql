-- Where a run is, for whoever wants to move it.
SELECT r.snapshot_id AS "snapshotId", r.execution_status AS "executionStatus", r.attempt, r.attempt + 1 AS "nextAttempt", substr(r.id, 5) AS "bareId", COALESCE(r.max_attempts, 1) AS "maxAttempts", r.task, COALESCE(r.machine, 'small-1x') AS machine, r.locked_version AS "lockedVersion",
  e.id AS "environmentId", e.type AS "environmentType", e.type = 'DEVELOPMENT' AS development,
  -- Deployed code gets the environment's own key. `data/omit@1` refuses an empty list, so development names what is never set.
  CASE WHEN e.type = 'DEVELOPMENT' THEN 'NOTHING' ELSE 'TRIGGER_RUN_TOKEN' END AS withheld, e.organization_id AS "organizationId", e.project_id AS "projectId", p.external_ref AS "projectRef", CAST(t.retry AS text) AS retry
FROM runs r
JOIN environments e ON e.id = r.environment_id
JOIN projects p ON p.id = e.project_id
LEFT JOIN worker_tasks t ON t.worker_id = r.worker_id AND t.task = r.task
WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)
