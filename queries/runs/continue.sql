-- A run goes on in a runner made from its checkpoint.
SELECT continue_suspended_run(r.id, :snapshotId) AS continued FROM runs r WHERE r.id = :id AND may_run(:caller, r.environment_id, :said)
