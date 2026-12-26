SELECT COALESCE(worker_seen_at > now() - interval '25 seconds', false) AS "isConnected" FROM environments WHERE id = :environmentId
