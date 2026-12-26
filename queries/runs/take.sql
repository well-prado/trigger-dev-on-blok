-- The runs a worker may start now, moved to PENDING_EXECUTING.
SELECT take_runs(:environmentId, CAST(:most AS integer)) AS runs
