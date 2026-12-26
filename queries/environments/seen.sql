-- Somebody's `trigger dev` is on. Written at most every ten seconds.
UPDATE environments SET worker_seen_at = now() WHERE id = :environmentId AND (worker_seen_at IS NULL OR worker_seen_at < now() - interval '10 seconds')
