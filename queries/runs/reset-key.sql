-- Lets a key make a new run, and takes it off the runs it made.
WITH freed AS (
  DELETE FROM idempotency_keys WHERE environment_id = :environmentId AND task = :task AND key = :key
)
UPDATE runs SET idempotency_key = NULL, idempotency_options = NULL WHERE environment_id = :environmentId AND task = :task AND idempotency_key = :key RETURNING id
