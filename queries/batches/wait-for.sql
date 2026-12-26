-- A run waits for the end of a batch it made; no row when it is not executing.
SELECT p.id FROM runs p WHERE p.id = :waiting AND p.environment_id = :environmentId AND wait_for_batch(p.id, :batch)
