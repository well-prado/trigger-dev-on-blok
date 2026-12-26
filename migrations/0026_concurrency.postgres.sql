-- The queues and limits of an environment as the API shows them, and how a person or a program changes them.

-- Whether a run holds a limit, for one key when it is given.
CREATE FUNCTION holds_limit(r runs, named text, wanted text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT FROM jsonb_array_elements(r.limits) l WHERE l ->> 'queue' = named AND (wanted IS NULL OR COALESCE(l ->> 'concurrencyKey', r.concurrency_key) = wanted))
$$;

-- How many runs that hold a queue or limit go on, of one key when it is given, and how many wait.
CREATE FUNCTION count_holders(q queues, wanted text, OUT running bigint, OUT queued bigint) LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF q.name LIKE 'limit/%' THEN
    SELECT count(*) INTO running FROM runs r WHERE environment_id = q.environment_id AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS') AND holds_limit(r, q.name, wanted);
    SELECT count(*) INTO queued FROM runs r WHERE environment_id = q.environment_id AND execution_status = 'QUEUED' AND limits <> '[]'
      AND limits @> jsonb_build_array(jsonb_build_object('queue', q.name)) AND holds_limit(r, q.name, wanted);
  ELSE
    SELECT count(*) INTO running FROM runs WHERE environment_id = q.environment_id AND queue = q.name AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS') AND (wanted IS NULL OR concurrency_key = wanted);
    SELECT count(*) INTO queued FROM runs WHERE environment_id = q.environment_id AND queue = q.name AND execution_status = 'QUEUED' AND (wanted IS NULL OR concurrency_key = wanted);
  END IF;
END
$$;

CREATE FUNCTION queue_message(q queues) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT joined_members(json_build_object('id', q.id, 'name', regexp_replace(q.name, '^task/', ''), 'type', CASE q.type WHEN 'NAMED' THEN 'custom' ELSE 'task' END,
    'running', h.running, 'queued', h.queued, 'paused', q.paused, 'version', CASE WHEN q.of_task THEN 'V2' ELSE 'V1' END, 'releaseConcurrencyOnWaitpoint', true,
    'concurrencyLimit', CASE WHEN NOT q.of_task THEN COALESCE(q.limit_override, q.concurrency_limit) END),
    CASE WHEN q.of_task THEN '{}' ELSE json_build_object('concurrency', json_build_object('current', COALESCE(q.limit_override, q.concurrency_limit),
      'base', CASE WHEN q.limit_overridden_at IS NOT NULL THEN q.concurrency_limit END, 'override', q.limit_override, 'overriddenAt', iso(q.limit_overridden_at), 'overriddenBy', NULL)) END)
  FROM count_holders(q, NULL) h
$$;

CREATE FUNCTION limit_message(q queues) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', 'climit_' || substr(q.id, 7), 'name', regexp_replace(q.name, '^limit/', ''),
    'perKey', json_build_object('current', CASE WHEN per_key IS NOT NULL THEN LEAST(per_key, e.max_concurrency) END, 'base', q.concurrency_limit, 'override', q.limit_override, 'overriddenAt', iso(q.limit_overridden_at)),
    'total', json_build_object('current', CASE WHEN total IS NOT NULL THEN LEAST(total, e.max_concurrency) END, 'base', q.total_limit, 'override', q.total_override, 'overriddenAt', iso(q.total_overridden_at)),
    'running', h.running, 'queued', h.queued, 'paused', q.paused)
  FROM environments e, count_holders(q, NULL) h, (SELECT COALESCE(q.limit_override, q.concurrency_limit) AS per_key, COALESCE(q.total_override, q.total_limit) AS total) b
  WHERE e.id = q.environment_id
$$;

-- A limit as it is for one concurrency key.
CREATE FUNCTION key_message(q queues, wanted text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('name', regexp_replace(q.name, '^limit/', ''), 'concurrencyKey', wanted,
    'perKey', json_build_object('current', COALESCE(own.most, base), 'base', base, 'override', own.most, 'expiresAt', iso(own.expires_at)), 'running', h.running, 'paused', q.paused)
  FROM environments e
  CROSS JOIN LATERAL (SELECT CASE WHEN per_key IS NOT NULL THEN LEAST(per_key, e.max_concurrency) END AS base FROM (SELECT COALESCE(q.limit_override, q.concurrency_limit) AS per_key) v) b
  LEFT JOIN LATERAL (SELECT LEAST(k.concurrency_limit, e.max_concurrency) AS most, k.expires_at FROM queue_key_limits k WHERE k.queue_id = q.id AND k.key = wanted AND k.expires_at > now() AND base IS NOT NULL) own ON true
  CROSS JOIN count_holders(q, wanted) h
  WHERE e.id = q.environment_id
$$;

CREATE FUNCTION is_listed_limit(q queues) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT q.of_task AND (q.name NOT LIKE '%task/%' OR COALESCE(q.limit_override, q.concurrency_limit, q.total_override, q.total_limit) IS NOT NULL)
$$;

-- A limit by its name; `task/<id>` is the own limit of a task, wherever its runs wait.
CREATE FUNCTION find_limit(environment text, named text) RETURNS SETOF queues LANGUAGE sql STABLE AS $$
  SELECT q.* FROM queues q WHERE environment_id = environment AND of_task AND (name = 'limit/' || named OR name = named) ORDER BY name LIKE 'limit/%' DESC LIMIT 1
$$;

-- A queue by its id, or by the name of its task or its own. A limit is none.
CREATE FUNCTION find_queue(environment text, kind text, named text) RETURNS SETOF queues LANGUAGE sql STABLE AS $$
  SELECT q.* FROM queues q WHERE environment_id = environment AND name NOT LIKE 'limit/%'
    AND CASE kind WHEN 'id' THEN id = named WHEN 'task' THEN name = 'task/' || regexp_replace(named, '^task/', '') ELSE name = named END
$$;

-- "1d12h" or a number of seconds; null when it is neither, or none at all.
CREATE FUNCTION seconds_in(duration text) RETURNS numeric LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN duration ~ '^\d{1,9}$' THEN CAST(duration AS numeric) WHEN duration ~ '^(\d{1,9}(hr|[smhdw]))+$' THEN (
    SELECT sum(CAST(part[1] AS numeric) * CASE part[2] WHEN 's' THEN 1 WHEN 'm' THEN 60 WHEN 'd' THEN 86400 WHEN 'w' THEN 604800 ELSE 3600 END)
    FROM regexp_matches(duration, '(\d+)(hr|[smhdw])', 'g') part) END
$$;

-- Does `action` to a limit: override, reset, pause or resume, all of it or for one `concurrencyKey`. Gives the limit as it is then,
-- or {"problem": "not_found" | "refused", "message"}.
CREATE FUNCTION change_limit(environment text, named text, action text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  q queues;
  most integer := (SELECT max_concurrency FROM environments WHERE id = environment);
  one text := asked ->> 'concurrencyKey';
  per_key integer := asked ->> 'perKey';
  total integer := asked ->> 'total';
  life numeric := CASE WHEN asked ? 'ttl' THEN seconds_in(asked ->> 'ttl') ELSE 604800 END;
  refused text;
BEGIN
  IF action = 'override' THEN
    refused := CASE WHEN one IS NOT NULL AND per_key IS NULL THEN 'A per-key override needs `perKey`'
      WHEN one IS NOT NULL AND total IS NOT NULL THEN '`total` is not per key; omit it when overriding one concurrencyKey'
      WHEN one IS NULL AND asked ? 'ttl' THEN '`ttl` only applies to a per-key override; pass `concurrencyKey` with it'
      WHEN per_key IS NULL AND total IS NULL THEN 'Provide at least one of `perKey` or `total`'
      WHEN per_key > most THEN format('`perKey` (%s) cannot exceed the environment limit (%s)', per_key, most)
      WHEN total > most THEN format('`total` (%s) cannot exceed the environment limit (%s)', total, most)
      WHEN life IS NULL OR life NOT BETWEEN 1 AND 2592000 THEN '`ttl` must be a duration such as "7d" or a number of seconds, up to 30 days' END;
  END IF;
  IF refused IS NULL THEN
    SELECT * INTO q FROM queues WHERE id = (SELECT id FROM find_limit(environment, named)) FOR NO KEY UPDATE;
    IF q.id IS NULL THEN RETURN json_build_object('problem', 'not_found', 'message', 'Concurrency limit not found'); END IF;
    refused := CASE WHEN action = 'override' AND one IS NOT NULL AND COALESCE(q.limit_override, q.concurrency_limit) IS NULL THEN format('Concurrency limit "%s" has no perKey bound to override for a key', named)
      WHEN action = 'reset' AND one IS NULL AND q.limit_overridden_at IS NULL AND q.total_overridden_at IS NULL THEN 'Concurrency limit has no override to reset' END;
  END IF;
  IF refused IS NOT NULL THEN RETURN json_build_object('problem', 'refused', 'message', refused); END IF;

  IF one IS NOT NULL THEN
    DELETE FROM queue_key_limits WHERE queue_id = q.id AND (key = one OR expires_at <= now());
    IF action = 'override' THEN INSERT INTO queue_key_limits VALUES (q.id, one, per_key, now() + make_interval(secs => life)); END IF;
    RETURN key_message(q, one);
  END IF;
  UPDATE queues SET paused = CASE action WHEN 'pause' THEN true WHEN 'resume' THEN false ELSE paused END,
    limit_override = CASE WHEN action <> 'reset' THEN COALESCE(per_key, limit_override) END,
    limit_overridden_at = CASE WHEN action <> 'reset' THEN CASE WHEN per_key IS NULL THEN limit_overridden_at ELSE now() END END,
    limit_override_percent = CASE WHEN action <> 'reset' AND per_key IS NULL THEN limit_override_percent END,
    total_override = CASE WHEN action <> 'reset' THEN COALESCE(total, total_override) END,
    total_overridden_at = CASE WHEN action <> 'reset' THEN CASE WHEN total IS NULL THEN total_overridden_at ELSE now() END END
  WHERE id = q.id RETURNING * INTO q;
  RETURN limit_message(q);
END
$$;

-- The same for a queue, whose limit is set as a number or as a part of what the environment has.
CREATE FUNCTION change_queue(environment text, named text, action text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  wanted integer := asked ->> 'concurrencyLimit';
  percent numeric := asked ->> 'percent';
  q queues;
  most integer := (SELECT max_concurrency FROM environments WHERE id = environment);
  refused text;
BEGIN
  IF action = 'override' AND num_nonnulls(wanted, percent) <> 1 THEN RETURN json_build_object('problem', 'refused', 'message', 'Provide exactly one of `concurrencyLimit` or `percent`'); END IF;
  SELECT * INTO q FROM queues WHERE id = (SELECT id FROM find_queue(environment, COALESCE(asked ->> 'type', 'id'), named)) FOR NO KEY UPDATE;
  IF q.id IS NULL THEN RETURN json_build_object('problem', 'not_found', 'message', CASE WHEN action IN ('pause', 'resume') THEN 'queue-not-found' ELSE 'Queue not found' END); END IF;
  refused := CASE WHEN action IN ('pause', 'resume') THEN NULL
    WHEN q.of_task THEN 'This queue''s concurrency is declared with the task `concurrency` option; manage it through the concurrency-limits endpoints instead (a task''s inline limit lives under its derived `task/<task-id>` name)'
    WHEN wanted > most THEN format('Concurrency limit (%s) cannot exceed the environment limit (%s)', wanted, most)
    WHEN action = 'reset' AND q.limit_overridden_at IS NULL THEN 'Queue is not overridden' END;
  IF refused IS NOT NULL THEN RETURN json_build_object('problem', 'refused', 'message', refused); END IF;

  IF action IN ('pause', 'resume') THEN
    UPDATE queues SET paused = action = 'pause' WHERE id = q.id RETURNING * INTO q;
  ELSE
    UPDATE queues SET limit_override = CASE WHEN action = 'override' THEN COALESCE(wanted, GREATEST(1, floor(most * percent / 100))) END,
      limit_override_percent = percent, limit_overridden_at = CASE WHEN action = 'override' THEN now() END
    WHERE id = q.id RETURNING * INTO q;
  END IF;
  RETURN queue_message(q);
END
$$;
