-- Makes a waitpoint wait for the next part sent to a run; no row when the environment has no such run.
SELECT true AS waits WHERE wait_for_part(:environmentId, :runId, :name, :id, CAST(:lastSeen AS bigint))
