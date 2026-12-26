-- Frees the idempotency key of a run, so that the next trigger with it starts another. No row when it has none.
WITH freed AS (
  DELETE FROM idempotency_keys k USING runs r WHERE r.id = :id AND r.environment_id = :environmentId AND k.environment_id = r.environment_id AND k.task = r.task AND k.key = r.idempotency_key
)
UPDATE runs SET idempotency_key = NULL WHERE id = :id AND environment_id = :environmentId AND idempotency_key IS NOT NULL RETURNING id
