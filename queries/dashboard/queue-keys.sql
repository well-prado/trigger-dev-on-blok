-- One page of the keys of a queue, with how each stands now next to what was measured of it.
SELECT milliseconds(now()) AS "loadedAt", COALESCE((
  SELECT json_agg(json_build_object('key', m ->> 'key', 'queued', now.queued, 'running', now.running, 'override', o.concurrency_limit, 'overrideExpiresAt', milliseconds(o.expires_at),
    'oldestWaitMs', GREATEST(0, milliseconds(now()) - milliseconds(now.oldest)), 'started', m -> 'started', 'peakBacklog', m -> 'peakBacklog', 'peakRunning', m -> 'peakRunning', 'meanWaitMs', m -> 'meanWaitMs') ORDER BY n)
  FROM json_array_elements(CAST(:measured AS json)) WITH ORDINALITY t (m, n)
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE r.execution_status = 'QUEUED') AS queued, count(*) FILTER (WHERE is_going(r.execution_status)) AS running, min(r.ready_at) FILTER (WHERE r.execution_status = 'QUEUED') AS oldest
    FROM runs r WHERE r.environment_id = :environmentId AND r.queue = :queue AND r.concurrency_key = m ->> 'key' AND r.finished_at IS NULL) now
  LEFT JOIN queues q ON q.environment_id = :environmentId AND q.name = :queue
  LEFT JOIN queue_key_limits o ON o.queue_id = q.id AND o.key = m ->> 'key' AND o.expires_at > now() AND COALESCE(q.limit_override, q.concurrency_limit) > 0
), '[]') AS rows
