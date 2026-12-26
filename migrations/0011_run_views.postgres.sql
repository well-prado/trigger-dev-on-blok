-- A run as the API shows it: in a list of related runs, in full, as a result and in the list of runs. Members it has
-- no value for are left out. As on the official server, an expired or timed out run counts neither as completed nor as failed.
-- A client that does not name the API's version (`x-trigger-api-version`) gets the names of before it.
CREATE FUNCTION status_named(status text, version text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN version = '2025-07-16' THEN status WHEN status = 'WAITING' THEN 'FROZEN' WHEN status = 'DEQUEUED' THEN 'EXECUTING' ELSE status END
$$;

-- `own_key`: the key as its caller wrote it, not the hash of it that was sent.
CREATE FUNCTION run_summary(r runs, version text, own_key boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_strip_nulls(json_build_object('id', r.id, 'taskIdentifier', r.task, 'idempotencyKey', COALESCE(CASE WHEN own_key THEN r.idempotency_options ->> 'key' END, r.idempotency_key), 'status', status_named(r.status, version),
    'createdAt', iso(r.created_at), 'updatedAt', iso(r.updated_at), 'startedAt', iso(r.started_at),
    'finishedAt', CASE WHEN r.started_at IS NOT NULL OR r.status <> 'CANCELED' THEN iso(r.finished_at) END,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END, 'delayedUntil', iso(r.delayed_until),
    'ttl', r.ttl, 'version', r.locked_version, 'costInCents', 0, 'baseCostInCents', 0, 'durationMs', r.duration_ms, 'isTest', r.is_test, 'depth', r.depth, 'tags', r.tags,
    'isQueued', r.status IN ('PENDING_VERSION', 'DELAYED', 'QUEUED'), 'isExecuting', status_named(r.status, version) IN ('DEQUEUED', 'EXECUTING', 'FROZEN'),
    'isWaiting', status_named(r.status, version) = 'WAITING', 'isCompleted', r.status IN ('COMPLETED', 'CANCELED', 'FAILED', 'CRASHED', 'SYSTEM_FAILURE'), 'isSuccess', r.status = 'COMPLETED',
    'isCancelled', r.status = 'CANCELED', 'isFailed', r.status IN ('COMPLETED', 'CANCELED', 'FAILED', 'CRASHED', 'SYSTEM_FAILURE') AND r.status <> 'COMPLETED',
    'triggerFunction', r.trigger_function, 'batchId', r.batch_id, 'region', COALESCE(r.region, r.environment_id)))
$$;

-- The members of one JSON object, then those of the other.
CREATE FUNCTION joined_members(a json, b json) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CAST('{' || string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ',') || '}' AS json)
  FROM (SELECT * FROM json_each(a) UNION ALL SELECT * FROM json_each(b)) m
  );
END
$$;

-- A run's error is stored as the worker sent it (TaskRunError); this is how the API tells it.
CREATE FUNCTION shown_error(e json) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE e ->> 'type'
    WHEN 'BUILT_IN_ERROR' THEN present_members(json_build_object('name', e -> 'name', 'message', e -> 'message', 'stackTrace', e -> 'stackTrace', 'causes', e -> 'causes'))
    WHEN 'INTERNAL_ERROR' THEN json_build_object('message', CASE
      WHEN e ->> 'code' = 'TASK_INPUT_ERROR' AND e ->> 'message' <> '' THEN 'TASK_INPUT_ERROR: ' || (e ->> 'message')
      ELSE 'trigger.dev internal error (' || (e ->> 'code') || ')' END)
    ELSE json_build_object('message', e -> 'raw')
  END WHERE e IS NOT NULL
  );
END
$$;

CREATE FUNCTION run_details(r runs, version text) RETURNS json LANGUAGE plpgsql STABLE SET plan_cache_mode = force_generic_plan AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT joined_members(run_summary(r, version, true), present_members(json_build_object(
    'metadata', shown_value(r.metadata, r.metadata_type), 'payload', shown_value(r.payload, r.payload_type),
    'output', shown_value(r.output, r.output_type), 'error', shown_error(r.error),
    'buffer', CASE WHEN r.buffer IS NOT NULL THEN present_members(json_build_object('bufferKey', r.buffer -> 'bufferKey', 'itemCount', r.buffer -> 'itemCount', 'closeReason', r.buffer -> 'closeReason',
      'firstItemAt', iso(to_timestamp(CAST(r.buffer ->> 'firstItemAt' AS bigint) / 1000.0)), 'closedAt', iso(to_timestamp(CAST(r.buffer ->> 'closedAt' AS bigint) / 1000.0)))) END, 'attemptCount', r.attempt, 'attempts', json_build_array(),
    'schedule', (SELECT present_members(json_build_object('id', s.id, 'externalId', s.external_id, 'deduplicationKey', CASE WHEN s.own_key THEN s.key END,
      'generator', json_build_object('type', 'CRON', 'expression', s.cron, 'description', s.description))) FROM schedules s WHERE s.id = r.schedule_id),
    'relatedRuns', present_members(json_build_object(
      'root', (SELECT run_summary(root, version, true) FROM runs root WHERE root.id = r.root_id),
      'parent', (SELECT run_summary(parent, version, true) FROM runs parent WHERE parent.id = r.parent_id),
      'children', COALESCE((SELECT json_agg(run_summary(child, version, true) ORDER BY child.created_at, child.id) FROM runs child WHERE child.parent_id = r.id), '[]')
    ))
  )))
  );
END
$$;

-- What a caller waiting for the run gets; null while it has none (an expired run never has one).
CREATE FUNCTION run_result(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN r.status = 'COMPLETED' THEN present_members(json_build_object('ok', true, 'id', r.id, 'taskIdentifier', r.task, 'output', r.output, 'outputType', r.output_type))
    WHEN r.status IN ('COMPLETED', 'CANCELED', 'FAILED', 'CRASHED', 'SYSTEM_FAILURE') THEN json_build_object('ok', false, 'id', r.id, 'taskIdentifier', r.task, 'error',
      CASE WHEN r.status = 'CANCELED' THEN json_build_object('type', 'INTERNAL_ERROR', 'code', 'TASK_RUN_CANCELLED') ELSE r.error END)
  END
$$;

CREATE FUNCTION run_listed(r runs, environment_slug text, version text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT joined_members(run_summary(r, version, false), present_members(json_build_object('env', json_build_object('id', r.environment_id, 'name', environment_slug),
    'metadata', shown_value(r.metadata, r.metadata_type), 'taskKind', r.task_kind)))
$$;

-- A length of time as people write it, `1h30m`; null when it is not one.
CREATE FUNCTION read_period(text) RETURNS interval LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN $1 ~ '^(\d{1,6}(w|d|h|hr|m|s))+$' THEN CAST(regexp_replace($1, '([a-z]+)', '\1 ', 'g') AS interval) END
$$;

-- A date in a query: milliseconds since 1970, or text.
CREATE FUNCTION read_date(text) RETURNS timestamptz LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN $1 ~ '^\d{1,15}$' THEN to_timestamp(CAST($1 AS bigint) / 1000.0) ELSE CAST($1 AS timestamptz) END
$$;
