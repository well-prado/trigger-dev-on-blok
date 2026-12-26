-- A run as its own page shows it: what it is, why it has not started, and what it handed over.

-- The runs a session went through before and after this one, when one stopped in the middle of a reply.
CREATE FUNCTION run_handovers(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object(
    'handedOverTo', (SELECT joined_members(n.handover, json_build_object('reason', n.reason, 'at', iso(n.created_at), 'from', json_build_object('friendlyId', r.id, 'version', r.locked_version), 'to', to_run))
      FROM (SELECT n.*, json_build_object('friendlyId', t.id, 'version', t.locked_version) AS to_run FROM session_runs n JOIN runs t ON t.id = n.run_id
        WHERE n.session_id = s.session_id AND (n.created_at, n.run_id) > (s.created_at, s.run_id) ORDER BY n.created_at, n.run_id LIMIT 1) n WHERE n.handover IS NOT NULL),
    'continuedFrom', CASE WHEN s.handover IS NOT NULL THEN joined_members(s.handover, json_build_object('reason', s.reason, 'at', iso(s.created_at),
      'from', (SELECT json_build_object('friendlyId', t.id, 'version', t.locked_version) FROM session_runs b JOIN runs t ON t.id = b.run_id
        WHERE b.session_id = s.session_id AND (b.created_at, b.run_id) < (s.created_at, s.run_id) ORDER BY b.created_at DESC, b.run_id DESC LIMIT 1),
      'to', json_build_object('friendlyId', r.id, 'version', r.locked_version))) END))
  FROM session_runs s WHERE s.run_id = r.id
$$;

CREATE FUNCTION is_failed(r runs) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT r.status IN ('FAILED', 'CRASHED', 'SYSTEM_FAILURE', 'EXPIRED', 'TIMED_OUT') $$;

-- The code a run is on, or null before it is on any.
CREATE FUNCTION run_version(r runs) RETURNS text LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT version FROM workers WHERE id = r.worker_id), r.locked_version) $$;

-- Why a run waits for a version, by the original's names for it.
CREATE FUNCTION wait_reason(r runs) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN r.status <> 'PENDING_VERSION' THEN CASE WHEN r.status = 'EXPIRED' AND r.external_deployment_id IS NOT NULL AND r.locked_version IS NULL THEN 'EXTERNAL_DEPLOYMENT_PENDING' END
    WHEN r.external_deployment_id IS NOT NULL AND r.locked_version IS NULL THEN 'EXTERNAL_DEPLOYMENT_PENDING'
    WHEN on_it.id IS NULL THEN 'NO_DEPLOYMENT'
    WHEN EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = on_it.id AND t.task = r.task) THEN 'QUEUE_NOT_FOUND'
    WHEN EXISTS (SELECT FROM worker_tasks t JOIN workers w ON w.id = t.worker_id WHERE w.environment_id = r.environment_id AND t.task = r.task) THEN 'TASK_NOT_IN_LATEST'
    ELSE 'TASK_NEVER_REGISTERED' END
  FROM (SELECT CASE WHEN r.locked_version IS NULL THEN current_worker(r.environment_id) ELSE (SELECT id FROM workers WHERE environment_id = r.environment_id AND version = r.locked_version) END AS id) on_it
$$;

-- What the run's own code reads as `ctx`.
CREATE FUNCTION run_context(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object(
    'run', present_members(json_build_object('id', r.id, 'tags', r.tags, 'isTest', r.is_test, 'isReplay', r.replayed_from IS NOT NULL, 'createdAt', iso(r.created_at), 'startedAt', iso(COALESCE(r.started_at, r.created_at)),
      'idempotencyKey', r.idempotency_key, 'maxAttempts', r.max_attempts, 'version', run_version(r), 'maxDuration', r.max_duration_seconds, 'parentTaskRunId', r.parent_id, 'rootTaskRunId', r.root_id,
      'priority', NULLIF(r.priority_ms / 1000, 0), 'region', CASE WHEN e.type <> 'DEVELOPMENT' THEN r.region END)),
    'attempt', json_build_object('number', GREATEST(r.attempt, 1), 'startedAt', iso(COALESCE(r.started_at, r.updated_at))),
    'task', json_build_object('id', r.task, 'filePath', COALESCE(w.file_path, 'unknown')),
    'queue', json_build_object('id', COALESCE(q.id, r.queue), 'name', r.queue),
    'organization', json_build_object('id', o.id, 'name', o.title, 'slug', o.slug), 'project', json_build_object('id', p.id, 'name', p.name, 'slug', p.slug, 'ref', p.external_ref),
    'machine', machine_message(COALESCE(r.machine, 'small-1x')), 'batch', CASE WHEN r.batch_id IS NOT NULL THEN json_build_object('id', r.batch_id) END,
    'environment', present_members(json_build_object('id', e.id, 'slug', e.slug, 'type', e.type, 'branchName', e.branch_name)),
    'deployment', (SELECT json_build_object('id', d.id, 'shortCode', d.short_code, 'version', d.version, 'runtime', d.runtime, 'runtimeVersion', d.runtime_version) FROM deployments d WHERE d.worker_id = r.worker_id LIMIT 1)))
  FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = e.organization_id
  LEFT JOIN worker_tasks w ON w.worker_id = r.worker_id AND w.task = r.task LEFT JOIN queues q ON q.environment_id = e.id AND q.name = r.queue
  WHERE e.id = r.environment_id
$$;

-- All the panel of a run says. Its data is still packed, as `<name>` and `<name>Type`.
CREATE FUNCTION run_shown(r runs, cached boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', substr(r.id, 5), 'friendlyId', r.id, 'status', run_status(r), 'statusReason', wait_reason(r), 'createdAt', iso(r.created_at), 'startedAt', iso(r.started_at),
      'executedAt', (SELECT iso(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.attempt > 0), 'updatedAt', iso(r.updated_at), 'delayUntil', iso(r.delayed_until),
      'queuedAt', (SELECT iso(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.execution_status = 'QUEUED'), 'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END,
      'completedAt', iso(r.finished_at), 'logsDeletedAt', NULL, 'ttl', r.ttl, 'taskIdentifier', r.task, 'version', run_version(r), 'externalDeploymentId', r.external_deployment_id,
      'sdkVersion', w.sdk_version, 'runtime', w.runtime, 'runtimeVersion', w.runtime_version, 'isTest', r.is_test, 'replayedFromTaskRunFriendlyId', r.replayed_from, 'environmentId', r.environment_id,
      'idempotencyKey', r.idempotency_key, 'idempotencyKeyExpiresAt', (SELECT iso(k.expires_at) FROM idempotency_keys k WHERE k.run_id = r.id LIMIT 1), 'debounce', NULL,
      'schedule', (SELECT json_build_object('friendlyId', s.id, 'generatorExpression', s.cron, 'description', s.description, 'timezone', s.timezone) FROM schedules s WHERE s.id = r.schedule_id))
    || jsonb_build_object('queue', json_build_object('name', r.queue, 'isCustomQueue', r.queue NOT LIKE 'task/%', 'concurrencyKey', r.concurrency_key), 'gates', NULLIF(r.limits, '[]'), 'tags', r.tags,
      'baseCostInCents', 0, 'costInCents', 0, 'totalCostInCents', 0, 'usageDurationMs', r.duration_ms, 'isFinished', r.finished_at IS NOT NULL, 'isRunning', r.status IN ('EXECUTING', 'WAITING'), 'isError', is_failed(r),
      'isAgentRun', x.run_id IS NOT NULL, 'isScheduled', r.schedule_id IS NOT NULL, 'isWebhook', false, 'isBufferedTask', false, 'payload', r.payload, 'payloadType', r.payload_type, 'output', r.output,
      'outputType', COALESCE(r.output_type, 'application/json'), 'error', r.error, 'metadata', r.metadata, 'metadataType', r.metadata_type,
      'relationships', json_build_object('root', (SELECT json_build_object('taskIdentifier', t.task, 'friendlyId', t.id, 'spanId', t.span_id, 'createdAt', iso(t.created_at), 'isParent', t.id = r.parent_id) FROM runs t WHERE t.id = r.root_id),
        'parent', (SELECT json_build_object('taskIdentifier', t.task, 'friendlyId', t.id, 'spanId', t.span_id) FROM runs t WHERE t.id = r.parent_id)))
    || jsonb_build_object('maxDurationInSeconds', r.max_duration_seconds, 'batch', CASE WHEN r.batch_id IS NOT NULL THEN json_build_object('friendlyId', r.batch_id) END,
      'session', (SELECT joined_members(json_build_object('friendlyId', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task,
          'status', CASE WHEN s.closed_at IS NOT NULL THEN 'CLOSED' WHEN s.expires_at < now() THEN 'EXPIRED' ELSE 'ACTIVE' END, 'reason', x.reason, 'triggeredAt', iso(x.created_at)), run_handovers(r)) FROM sessions s WHERE s.id = x.session_id),
      'engine', 'V2', 'region', (SELECT json_build_object('name', COALESCE(g.name, r.region), 'location', NULL) FROM environments e LEFT JOIN worker_groups g ON g.name = r.region
        WHERE e.id = r.environment_id AND e.type <> 'DEVELOPMENT' AND r.region IS NOT NULL LIMIT 1),
      'workerQueue', COALESCE(r.region, r.environment_id), 'traceId', r.trace_id, 'spanId', r.span_id, 'isCached', cached, 'isBuffered', false, 'machinePreset', r.machine, 'taskEventStore', 'taskEvent')
  FROM (SELECT 1) one LEFT JOIN workers w ON w.id = r.worker_id LEFT JOIN session_runs x ON x.run_id = r.id
$$;

-- What says why a run has not started; null once it has.
CREATE FUNCTION run_wait_facts(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('status', run_status(r), 'statusReason', wait_reason(r), 'createdAt', iso(r.created_at),
    'queuedAt', (SELECT iso(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.execution_status = 'QUEUED'), 'delayUntil', iso(r.delayed_until), 'ttl', r.ttl,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END, 'taskIdentifier', r.task, 'queueName', r.queue, 'lockedVersion', r.locked_version, 'externalDeploymentId', r.external_deployment_id,
    'queue', (SELECT json_build_object('friendlyId', q.id, 'paused', q.paused) FROM queues q WHERE q.environment_id = e.id AND q.name = r.queue),
    'environment', json_build_object('type', e.type, 'branchName', e.branch_name, 'paused', e.paused, 'limit', e.max_concurrency, 'connected', COALESCE(e.worker_seen_at > now() - interval '1 minute', false)),
    'current', (SELECT json_build_object('version', w.version, 'shortCode', d.short_code) FROM workers w LEFT JOIN deployments d ON d.worker_id = w.id WHERE w.id = current_worker(e.id) LIMIT 1),
    'previousVersion', (SELECT w.version FROM worker_tasks t JOIN workers w ON w.id = t.worker_id WHERE w.environment_id = e.id AND t.task = r.task ORDER BY w.created_at DESC LIMIT 1),
    'deployingVersion', CASE WHEN r.status = 'QUEUED' THEN (SELECT json_build_object('version', d.version, 'shortCode', d.short_code, 'status', d.status, 'since', iso(d.created_at)) FROM deployments d
      WHERE d.environment_id = e.id AND d.version = r.locked_version AND d.status IN ('PENDING', 'INSTALLING', 'BUILDING', 'DEPLOYING') LIMIT 1) END,
    'versions', COALESCE((SELECT json_agg(json_build_object('version', v.version, 'shortCode', v.short_code, 'at', iso(v.at), 'hasTask', EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = v.id AND t.task = r.task),
        'hasQueue', EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = v.id AND t.queue = r.queue), 'current', v.id = current_worker(e.id), 'locked', v.version = COALESCE(r.locked_version, '')) ORDER BY v.at)
      FROM (SELECT w.id, w.version, d.short_code, COALESCE(d.ended_at, w.created_at) AS at FROM workers w LEFT JOIN deployments d ON d.worker_id = w.id
        WHERE w.environment_id = e.id AND w.ready ORDER BY w.version = COALESCE(r.locked_version, '') DESC, w.created_at DESC LIMIT 5) v), '[]'))
  FROM environments e WHERE e.id = r.environment_id AND (r.status IN ('PENDING_VERSION', 'DELAYED', 'QUEUED') AND r.started_at IS NULL OR r.status = 'EXPIRED' AND wait_reason(r) IS NOT NULL)
$$;

CREATE INDEX run_waits_waitpoint ON run_waits (waitpoint_id);

-- A waitpoint as its page and the panel of a span show it, with the runs that wait or waited for it.
CREATE FUNCTION waitpoint_shown(w waitpoints, origin text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CAST(token_shown(w, origin, '["admin"]') AS jsonb) || jsonb_build_object('timeoutAt', iso(w.completes_at), 'completedAfter', iso(w.completes_at), 'inactiveIdempotencyKey', NULL,
    'connectedRuns', COALESCE((SELECT jsonb_agg(CAST(run_row(l.r, e, false) AS jsonb) || jsonb_build_object('environment', environment_person(e)) ORDER BY (l.r).created_at DESC, (l.r).id DESC)
      FROM (SELECT r AS r FROM runs r WHERE r.id IN (SELECT run_id FROM run_waits WHERE waitpoint_id = w.id) ORDER BY r.created_at DESC LIMIT 5) l JOIN environments e ON e.id = (l.r).environment_id), '[]'))
$$;

CREATE FUNCTION url_decoded(said text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT COALESCE(convert_from(string_agg(CASE WHEN part[1] ~ '^%[0-9a-fA-F]{2}$' THEN decode(substr(part[1], 2), 'hex') ELSE convert_to(part[1], 'UTF8') END, '' ORDER BY number), 'UTF8'), '')
  FROM regexp_matches(replace(said, '+', ' '), '%[0-9a-fA-F]{2}|[^%]+|%', 'g') WITH ORDINALITY AS parts (part, number)
$$;

-- `?a=1&b=2&b=3` as {"a": "1", "b": ["2", "3"]}, the way a query comes to a workflow.
CREATE FUNCTION read_query(said text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_object_agg(name, CASE WHEN jsonb_array_length(given) = 1 THEN given -> 0 ELSE given END), '{}') FROM (
    SELECT url_decoded(split_part(pair, '=', 1)) AS name, jsonb_agg(url_decoded(substr(pair, strpos(pair, '=') + 1)) ORDER BY number) AS given
    FROM string_to_table(ltrim(said, '?'), '&') WITH ORDINALITY AS pairs (pair, number) WHERE strpos(pair, '=') > 0 GROUP BY 1
  ) fields
$$;

-- The runs around one, as the list it was opened from had them; `state` is the address of that list.
CREATE FUNCTION runs_around(environment text, state text, here text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH list AS (
    SELECT asked, runs_page(environment, asked, 25) AS page FROM (SELECT read_query(url_decoded(state)) AS asked) q WHERE state <> ''
  )
  SELECT json_build_object('runs', page -> 'runs', 'pagination', page -> 'pagination',
    'prevPageLastRun', CASE WHEN page #>> '{runs,0,friendlyId}' = here AND page #>> '{pagination,previous}' IS NOT NULL THEN
      (SELECT json_build_object('friendlyId', r ->> 'friendlyId', 'spanId', r ->> 'spanId', 'cursor', page #>> '{pagination,previous}')
        FROM (SELECT runs_page(environment, asked || jsonb_build_object('cursor', page #>> '{pagination,previous}', 'direction', 'backward'), 1) #> '{runs,0}') p (r)) END,
    'nextPageFirstRun', CASE WHEN page #>> '{runs,-1,friendlyId}' = here AND page #>> '{pagination,next}' IS NOT NULL THEN
      (SELECT json_build_object('friendlyId', r ->> 'friendlyId', 'spanId', r ->> 'spanId', 'cursor', page #>> '{pagination,next}')
        FROM (SELECT runs_page(environment, asked || jsonb_build_object('cursor', page #>> '{pagination,next}', 'direction', 'forward'), 1) #> '{runs,0}') p (r)) END)
  FROM list
$$;
