-- The idempotency key that a run was made with.
SELECT r.task, r.idempotency_key AS key FROM runs r WHERE r.id = :id AND r.environment_id = :environmentId
