-- The charts of the queues, the page of one queue, and what keeps a run waiting in its queue.

-- The time the pages of the queues show: what the address asks, else the one last picked, never more than 30 days.
CREATE FUNCTION queue_period(said text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN said ~ '^\d{1,6}[mhd]$' AND CAST(left(said, -1) AS integer) * CASE right(said, 1) WHEN 'm' THEN 1 WHEN 'h' THEN 60 ELSE 1440 END BETWEEN 1 AND 43200 THEN said END
$$;
CREATE FUNCTION queue_window(asked jsonb, usual text, OUT "from" bigint, OUT "to" bigint) LANGUAGE sql STABLE AS $$
  WITH a AS (
    SELECT milliseconds(now()) AS now, queue_period(asked ->> 'period') AS period, COALESCE(queue_period(usual), '1h') AS otherwise,
      CASE WHEN asked ->> 'from' ~ '^\d{1,15}$' THEN CAST(asked ->> 'from' AS bigint) END AS since, CASE WHEN asked ->> 'to' ~ '^\d{1,15}$' THEN CAST(asked ->> 'to' AS bigint) END AS until
  ), w AS (
    SELECT now, CASE WHEN period IS NULL THEN since END AS since, CASE WHEN period IS NULL THEN until END AS until, CAST(left(p, -1) AS bigint) * CASE right(p, 1) WHEN 'm' THEN 60000 WHEN 'h' THEN 3600000 ELSE 86400000 END AS length
    FROM a CROSS JOIN LATERAL (SELECT COALESCE(period, otherwise) AS p) p
  )
  SELECT f, GREATEST(f, COALESCE(until, now)) FROM w CROSS JOIN LATERAL (SELECT GREATEST(COALESCE(since, now - length), now - 2592000000) AS f) f
$$;

-- What a key is allowed for a while in place of its queue's own limit, which must be there.
CREATE FUNCTION key_override(q queues, wanted text) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT k.concurrency_limit FROM queue_key_limits k WHERE k.queue_id = q.id AND k.key = wanted AND k.expires_at > now() AND COALESCE(q.limit_override, q.concurrency_limit) > 0
$$;

-- What is between a waiting run and its start, now: how full its queue, its key, the limits it holds and the environment are.
CREATE FUNCTION run_waiting(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('queued', whole.queued, 'running', whole.running, 'concurrencyLimit', COALESCE(q.limit_override, q.concurrency_limit),
    'env', json_build_object('running', (SELECT count(*) FROM runs o WHERE o.environment_id = e.id AND is_going(o.execution_status)), 'limit', floor(e.max_concurrency * e.burst_factor), 'baseLimit', e.max_concurrency),
    'total', CASE WHEN COALESCE(q.total_override, q.total_limit) IS NOT NULL THEN json_build_object('running', whole.running, 'limit', LEAST(COALESCE(q.total_override, q.total_limit), e.max_concurrency)) END,
    'concurrencyKey', CASE WHEN r.concurrency_key <> '' THEN json_build_object('key', r.concurrency_key, 'queued', own.queued, 'running', own.running, 'limitOverride', key_override(q, r.concurrency_key)) END,
    'limits', COALESCE((
      SELECT json_agg(json_build_object('name', regexp_replace(l.name, '^limit/', ''), 'paused', l.paused, 'queued', all_of.queued,
        'perKey', CASE WHEN per.n IS NOT NULL THEN json_build_object('key', held.key, 'running', of_key.running, 'limit', LEAST(per.n, e.max_concurrency)) END,
        'total', CASE WHEN COALESCE(l.total_override, l.total_limit) IS NOT NULL THEN json_build_object('running', all_of.running, 'limit', LEAST(COALESCE(l.total_override, l.total_limit), e.max_concurrency)) END) ORDER BY held.n)
      FROM (SELECT h ->> 'queue' AS name, COALESCE(NULLIF(h ->> 'concurrencyKey', ''), NULLIF(r.concurrency_key, '')) AS key, n FROM jsonb_array_elements(r.limits) WITH ORDINALITY t (h, n)) held
      JOIN queues l ON l.environment_id = e.id AND l.name = held.name CROSS JOIN LATERAL count_holders(l, NULL) all_of CROSS JOIN LATERAL count_holders(l, held.key) of_key
      CROSS JOIN LATERAL (SELECT COALESCE(key_override(l, held.key), l.limit_override, l.concurrency_limit) AS n) per), '[]'))
  FROM environments e LEFT JOIN queues q ON q.environment_id = e.id AND q.name = r.queue
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE is_going(o.execution_status)) AS running, count(*) FILTER (WHERE o.execution_status = 'QUEUED') AS queued
    FROM runs o WHERE o.environment_id = e.id AND o.queue = r.queue AND o.finished_at IS NULL) whole
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE is_going(o.execution_status)) AS running, count(*) FILTER (WHERE o.execution_status = 'QUEUED') AS queued
    FROM runs o WHERE o.environment_id = e.id AND o.queue = r.queue AND o.concurrency_key = r.concurrency_key AND o.finished_at IS NULL) own
  WHERE e.id = r.environment_id AND r.status IN ('QUEUED', 'DELAYED', 'PENDING_VERSION')
$$;

-- The page of one queue, as it is now.
CREATE FUNCTION queue_page(e environments, wanted text, usual text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('queue', queue_row(q), 'fullName', q.name, 'queuedRunsPath', at.path || '/runs?queues=' || url_encoded(q.name) || '&statuses=PENDING&period=30d&rootOnly=false',
    'environmentConcurrencyLimit', e.max_concurrency, 'ckBreakdown', json_build_object('totalBackloggedKeys', k.count, 'keys', k.keys),
    'oldestQueuedAt', (SELECT milliseconds(min(r.ready_at)) FROM runs r WHERE r.environment_id = e.id AND r.queue = q.name AND r.execution_status = 'QUEUED'),
    'loadedAt', milliseconds(now()), 'backPath', at.path || '/concurrency', 'defaultPeriod', COALESCE(queue_period(usual), '1h'), 'maxPeriodDays', 30, 'canWriteTasks', true, 'alertsEnabled', false,
    'ids', json_build_object('organizationId', e.organization_id, 'projectId', e.project_id, 'environmentId', e.id))
  FROM queues q CROSS JOIN LATERAL (SELECT environment_path(e.id) AS path) at CROSS JOIN LATERAL (
    -- The keys whose oldest run waits the longest.
    SELECT count(*) AS count, COALESCE(json_agg(json_build_object('concurrencyKey', w.key, 'queued', w.queued, 'running', w.running, 'oldestEnqueuedAt', milliseconds(w.oldest)) ORDER BY w.place) FILTER (WHERE w.place <= 50), '[]') AS keys
    FROM (SELECT g.*, row_number() OVER (ORDER BY g.oldest, g.key) AS place FROM (
      SELECT r.concurrency_key AS key, count(*) FILTER (WHERE r.execution_status = 'QUEUED') AS queued, count(*) FILTER (WHERE is_going(r.execution_status)) AS running, min(r.ready_at) FILTER (WHERE r.execution_status = 'QUEUED') AS oldest
      FROM runs r WHERE r.environment_id = e.id AND r.queue = q.name AND r.finished_at IS NULL AND r.concurrency_key <> '' GROUP BY r.concurrency_key) g WHERE g.queued > 0) w
  ) k WHERE q.environment_id = e.id AND q.id = wanted AND q.name NOT LIKE 'limit/%'
$$;
