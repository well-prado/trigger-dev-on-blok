-- A sandbox to ask for, while its run still waits for it.
SELECT s.environment_id AS "environmentId" FROM sandboxes s JOIN runs r ON r.id = s.run_id
WHERE s.name = :name AND s.state = 'starting' AND r.execution_status = 'PENDING_EXECUTING' AND r.snapshot_id = s.taken #>> '{snapshot,friendlyId}'
