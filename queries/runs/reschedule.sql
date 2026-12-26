-- Moves the start of a run that is still delayed.
UPDATE runs SET delayed_until = CAST(:delayedUntil AS timestamptz), updated_at = now(),
  expires_at = CAST(:delayedUntil AS timestamptz) + make_interval(secs => ttl_seconds)
WHERE id = :id AND environment_id = :environmentId AND status = 'DELAYED'
RETURNING id
