-- The runner of a waiting run asks to be saved.
UPDATE sandboxes s SET waits_in = r.snapshot_id FROM runs r
WHERE s.runner = :runner AND r.id = :runId AND s.run_id = r.id AND may_run(:caller, r.environment_id, :said) AND s.state IN ('starting', 'running', 'resuming', 'freezing')
  AND r.snapshot_id = :snapshotId AND r.execution_status = 'EXECUTING_WITH_WAITPOINTS'
RETURNING s.name
