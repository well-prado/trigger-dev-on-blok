-- Cancels a run that has not ended. One that has keeps its end; no row when the environment has no such run.
SELECT r.id, cancel_runs(ARRAY[r.id], 'Canceled by user', false) AS canceled FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
