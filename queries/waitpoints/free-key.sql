-- An idempotency key past its time stops naming its token.
UPDATE waitpoints SET idempotency_key = NULL WHERE environment_id = :environmentId AND idempotency_key = CAST(:idempotencyKey AS text) AND idempotency_expires_at <= now()
RETURNING id
