-- Why a run asked for cannot start: its version, queue or region is not there, it holds too many limits, or the run that would wait for it has ended.
SELECT COALESCE(
  (SELECT 'Cannot trigger ' || :task || ' as the parent run has a status of ' || CASE p.status WHEN 'COMPLETED' THEN 'COMPLETED_SUCCESSFULLY' WHEN 'FAILED' THEN 'COMPLETED_WITH_ERRORS' ELSE p.status END FROM runs p
    WHERE CAST(:waits AS boolean) AND p.id = CAST(:waiting AS text) AND p.environment_id = :environmentId AND p.execution_status = 'FINISHED'),
  trigger_problem(:environmentId, :task, :region, :lockedVersion, :externalDeploymentId, :queue, CAST(:limits AS jsonb))
) AS problem
