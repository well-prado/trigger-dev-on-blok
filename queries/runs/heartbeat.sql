-- The worker of a run is alive. The time it gives up at moves on without a new snapshot; one that comes late moves nothing.
-- No row when the run is not the caller's.
WITH kept AS (
  UPDATE runs SET due_at = now() + CASE execution_status WHEN 'PENDING_EXECUTING' THEN interval '60 seconds' ELSE interval '5 minutes' END
  WHERE id = :id AND snapshot_id = :snapshotId AND may_run(:caller, environment_id, :said) AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS')
)
SELECT id FROM runs WHERE id = :id AND may_run(:caller, environment_id, :said)
