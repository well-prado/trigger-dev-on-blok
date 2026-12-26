-- A token to wait for, or the one its idempotency key already made.
INSERT INTO waitpoints AS w (id, environment_id, type, completes_at, idempotency_key, idempotency_expires_at, tags)
VALUES (:id, :environmentId, :type, CAST(:completesAt AS timestamptz), CAST(:idempotencyKey AS text), CAST(:idempotencyExpiresAt AS timestamptz),
  ARRAY(SELECT jsonb_array_elements_text(COALESCE(CAST(:tags AS jsonb), '[]'))))
-- A key that ended goes on to the new token.
ON CONFLICT (environment_id, idempotency_key) DO UPDATE SET idempotency_key = excluded.idempotency_key
RETURNING w.id, w.callback_key AS "callbackKey", w.id <> :id AS "isCached"
