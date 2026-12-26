-- Buffered tasks on the screens: their page, the filter by buffer key, the items of a run, the test form and the limits.

-- How a window became a run; null for a run no window made.
CREATE FUNCTION window_shown(r runs) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT r.buffer - 'region' || jsonb_build_object('firstItemAt', iso(to_timestamp(CAST(r.buffer ->> 'firstItemAt' AS bigint) / 1000.0)), 'closedAt', iso(to_timestamp(CAST(r.buffer ->> 'closedAt' AS bigint) / 1000.0)))
$$;

-- As in 0019, with the looks of a run's own span: what started it.
CREATE OR REPLACE VIEW trace_spans AS
  SELECT r.environment_id, r.trace_id, r.span_id, r.parent_span_id AS parent_id, r.id AS run_id, r.task, 'SERVER' AS kind, 'TRACE' AS level, r.task AS message,
    nanoseconds(r.created_at) AS started_ns, COALESCE(nanoseconds(r.finished_at) - nanoseconds(r.created_at), 0) AS duration_ns,
    r.finished_at IS NULL AS is_partial, r.finished_at IS NOT NULL AND r.status <> 'COMPLETED' AS is_error, r.finished_at IS NOT NULL AND r.status = 'CANCELED' AS is_cancelled,
    CAST(NULL AS integer) AS attempt, CAST(NULL AS json) AS properties, json_build_object('icon', CASE WHEN r.buffer IS NOT NULL THEN 'buffered' WHEN r.trigger_source = 'schedule' THEN 'scheduled' WHEN r.trigger_source = 'webhook' THEN 'webhook' ELSE 'task' END, 'variant', 'primary') AS style, CAST(NULL AS json) AS events,
    CASE WHEN r.finished_at IS NOT NULL AND r.status <> 'COMPLETED' THEN json_build_object('status', r.status, 'error', r.error, 'time', iso(r.finished_at)) END AS ending
  FROM runs r
  UNION ALL
  SELECT e.environment_id, e.trace_id, e.span_id, e.parent_id, CASE WHEN w.ended THEN e.waiting ELSE e.run_id END, r.task, e.kind, e.level, CASE WHEN w.ended THEN r.task ELSE e.message END,
    e.started_ns, CASE WHEN w.ended THEN nanoseconds(r.finished_at) - e.started_ns ELSE e.duration_ns END,
    e.is_partial AND NOT w.ended, CASE WHEN w.ended THEN r.status <> 'COMPLETED' ELSE e.is_error END, false,
    e.attempt, e.properties, e.style, e.events, NULL
  FROM run_events e LEFT JOIN runs r ON r.id = e.run_id
  CROSS JOIN LATERAL (SELECT e.is_partial AND e.waits_for IS NOT NULL AND r.finished_at IS NOT NULL AS ended) w;

CREATE OR REPLACE FUNCTION run_row(r runs, e environments, with_data boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(r.id, 5), 'number', 1, 'friendlyId', r.id, 'createdAt', iso(r.created_at), 'triggeredAt', iso(r.created_at), 'updatedAt', iso(r.updated_at),
    'startedAt', iso(r.started_at), 'delayUntil', iso(r.delayed_until), 'hasFinished', r.finished_at IS NOT NULL, 'finishedAt', iso(r.finished_at), 'isTest', r.is_test,
    'status', run_status(r), 'version', r.locked_version, 'taskIdentifier', r.task, 'spanId', r.span_id, 'isReplayable', true, 'isCancellable', r.finished_at IS NULL,
    'isPending', r.status IN ('QUEUED', 'PENDING_VERSION'), 'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug), 'idempotencyKey', r.idempotency_key, 'ttl', r.ttl,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END, 'costInCents', 0, 'baseCostInCents', 0, 'usageDurationMs', COALESCE(r.duration_ms, 0),
    'tags', ARRAY(SELECT t FROM unnest(r.tags) t ORDER BY t COLLATE "und-x-icu"), 'depth', r.depth, 'rootTaskRunId', substr(r.root_id, 5),
    'metadata', CASE WHEN with_data THEN r.metadata END, 'metadataType', CASE WHEN with_data THEN r.metadata_type END,
    'payload', CASE WHEN with_data THEN r.payload END, 'payloadType', CASE WHEN with_data THEN r.payload_type END,
    'output', CASE WHEN with_data THEN r.output END, 'outputType', CASE WHEN with_data THEN r.output_type END,
    'machinePreset', r.machine, 'queue', queue_shown(r.queue), 'region', COALESCE(r.region, r.environment_id),
    'taskKind', run_kind(r), 'buffer', r.buffer,
    'latestReplay', (SELECT json_build_object('friendlyId', p.id, 'status', run_status(p)) FROM runs p
      WHERE p.replayed_from = r.id AND p.environment_id = r.environment_id AND p.created_at > now() - interval '14 days' ORDER BY p.created_at DESC LIMIT 1))
$$;

CREATE OR REPLACE FUNCTION runs_asked(environment text, asked jsonb) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM (
    SELECT asked_list(asked, 'runId') AS ids, asked_list(asked, 'tasks') AS tasks, statuses_meant(asked_list(asked, 'statuses')) AS statuses, asked_list(asked, 'tags') AS tags,
      asked_list(asked, 'queues') AS queues, asked_list(asked, 'versions') AS versions, asked_list(asked, 'regions') AS regions, asked_list(asked, 'machines') AS machines,
      asked_list(asked, 'sources') AS sources, NULLIF(asked ->> 'batchId', '') AS batch, NULLIF(asked ->> 'scheduleId', '') AS schedule, NULLIF(asked ->> 'bulkId', '') AS bulk, NULLIF(asked ->> 'bufferKey', '') AS buffer_key,
      regexp_replace(NULLIF(asked ->> 'errorId', ''), '^error_', '') AS error, asked ->> 'rootOnly' = 'true' AS root_only,
      COALESCE(CASE WHEN asked ->> 'period' = 'all' THEN '-infinity' ELSE now() - read_period(asked ->> 'period') END, read_date(NULLIF(asked ->> 'from', '')),
        CASE WHEN asked_list(asked, 'runId') IS NULL AND NULLIF(asked ->> 'to', '') IS NULL THEN now() - interval '7 days' ELSE '-infinity' END) AS since,
      COALESCE(read_date(NULLIF(asked ->> 'to', '')), 'infinity') AS until
  ) f JOIN runs r ON r.environment_id = environment AND r.created_at BETWEEN f.since AND f.until
  WHERE (f.ids IS NULL OR r.id = ANY (f.ids)) AND (f.tasks IS NULL OR r.task = ANY (f.tasks)) AND (f.statuses IS NULL OR r.status = ANY (f.statuses))
    AND (f.tags IS NULL OR r.tags && f.tags) AND (f.queues IS NULL OR r.queue = ANY (f.queues)) AND (f.versions IS NULL OR r.locked_version = ANY (f.versions))
    AND (f.regions IS NULL OR COALESCE(r.region, r.environment_id) = ANY (f.regions)) AND (f.machines IS NULL OR r.machine = ANY (f.machines))
    AND (f.batch IS NULL OR r.batch_id = f.batch) AND (f.schedule IS NULL OR r.schedule_id = f.schedule) AND (f.error IS NULL OR r.error_fingerprint = f.error)
    AND (f.bulk IS NULL OR r.bulk_actions @> ARRAY[f.bulk]) AND (f.buffer_key IS NULL OR r.buffer ->> 'bufferKey' = f.buffer_key)
    AND (NOT COALESCE(f.root_only, false) OR r.root_id IS NULL)
    AND (f.sources IS NULL OR run_kind(r) = ANY (f.sources))
$$;

CREATE OR REPLACE FUNCTION runs_page(environment text, asked jsonb, size integer) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT COALESCE(asked ->> 'direction' = 'backward', false) AS backward, asked ? 'sc' AS with_data,
      (SELECT ROW(c.created_at, c.id) FROM runs c WHERE c.id = asked ->> 'cursor' AND c.environment_id = environment) AS edge
  ), items AS (
    SELECT r.id, r.created_at, row_number() OVER (ORDER BY CASE WHEN q.backward THEN r.created_at END, CASE WHEN q.backward THEN r.id END, r.created_at DESC, r.id DESC) AS place
    FROM q CROSS JOIN runs_asked(environment, asked) r
    WHERE NULLIF(asked ->> 'cursor', '') IS NULL OR CASE WHEN q.backward THEN ROW(r.created_at, r.id) > q.edge ELSE ROW(r.created_at, r.id) < q.edge END
    ORDER BY place LIMIT size + 1
  ), page AS (
    SELECT * FROM items WHERE place <= size
  )
  SELECT json_build_object(
    'runs', COALESCE((SELECT json_agg(run_row(r, e, with_data) ORDER BY r.created_at DESC, r.id DESC) FROM page JOIN runs r USING (id) JOIN environments e ON e.id = r.environment_id), '[]'),
    'pagination', cursors(asked, (SELECT count(*) FROM items), size, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1), (SELECT id FROM page ORDER BY created_at, id LIMIT 1)),
    'possibleTasks', possible_tasks(environment), 'bulkActions', recent_bulk_actions(environment, NULLIF(asked ->> 'bulkId', '')),
    'filters', json_build_object('tasks', COALESCE(asked_list(asked, 'tasks'), '{}'), 'versions', COALESCE(asked_list(asked, 'versions'), '{}'),
      'statuses', COALESCE(asked_list(asked, 'statuses'), '{}'), 'bufferKeys', COALESCE(asked_list(asked, 'bufferKey'), '{}'),
      'from', iso(read_date(NULLIF(asked ->> 'from', ''))), 'to', iso(read_date(NULLIF(asked ->> 'to', ''))),
      'period', COALESCE(NULLIF(asked ->> 'period', ''), CASE WHEN COALESCE(NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL THEN '7d' END),
      'isDefaultPeriod', COALESCE(NULLIF(asked ->> 'period', ''), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL),
    'hasFilters', EXISTS (SELECT 1 FROM jsonb_each_text(asked) f WHERE f.value <> '' AND f.value <> '[]' AND (f.key = ANY (
      '{tasks,versions,statuses,bulkId,bufferKey,scheduleId,tags,batchId,runId,queues,regions,machines,errorId,sources,period,from,to}') OR f.key = 'rootOnly' AND f.value = 'true')),
    'hasAnyRuns', EXISTS (SELECT 1 FROM runs r WHERE r.environment_id = environment))
  FROM q
$$;

CREATE OR REPLACE FUNCTION run_shown(r runs, cached boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', substr(r.id, 5), 'friendlyId', r.id, 'status', run_status(r), 'statusReason', wait_reason(r), 'createdAt', iso(r.created_at), 'startedAt', iso(r.started_at),
      'executedAt', (SELECT iso(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.attempt > 0), 'updatedAt', iso(r.updated_at), 'delayUntil', iso(r.delayed_until),
      'queuedAt', (SELECT iso(min(s.created_at)) FROM run_snapshots s WHERE s.run_id = r.id AND s.execution_status = 'QUEUED'), 'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END,
      'completedAt', iso(r.finished_at), 'logsDeletedAt', NULL, 'ttl', r.ttl, 'taskIdentifier', r.task, 'version', run_version(r), 'externalDeploymentId', r.external_deployment_id,
      'sdkVersion', w.sdk_version, 'runtime', w.runtime, 'runtimeVersion', w.runtime_version, 'isTest', r.is_test, 'replayedFromTaskRunFriendlyId', r.replayed_from, 'environmentId', r.environment_id,
      'idempotencyKey', r.idempotency_key, 'idempotencyKeyExpiresAt', (SELECT iso(k.expires_at) FROM idempotency_keys k WHERE k.run_id = r.id LIMIT 1), 'debounce', NULL,
      'schedule', (SELECT json_build_object('friendlyId', s.id, 'generatorExpression', s.cron, 'description', s.description, 'timezone', s.timezone) FROM schedules s WHERE s.id = r.schedule_id))
    || jsonb_build_object('queue', json_build_object('name', r.queue, 'isCustomQueue', r.queue NOT LIKE 'task/%', 'concurrencyKey', r.concurrency_key), 'gates', NULLIF(r.limits, '[]'), 'tags', r.tags,
      'baseCostInCents', 0, 'costInCents', 0, 'totalCostInCents', 0, 'usageDurationMs', r.duration_ms, 'isFinished', r.finished_at IS NOT NULL, 'isRunning', r.status IN ('EXECUTING', 'WAITING'), 'isError', is_failed(r),
      'isAgentRun', x.run_id IS NOT NULL, 'isScheduled', r.schedule_id IS NOT NULL, 'isWebhook', false, 'isBufferedTask', r.buffer IS NOT NULL, 'buffer', window_shown(r), 'payload', r.payload, 'payloadType', r.payload_type, 'output', r.output,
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

CREATE OR REPLACE FUNCTION task_path(environment text, wanted text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT environment_path(environment) || COALESCE((SELECT CASE trigger_source(t.trigger_source) WHEN 'SCHEDULED' THEN '/tasks/scheduled/' WHEN 'WEBHOOK' THEN '/webhooks/' WHEN 'AGENT' THEN '/agents/' WHEN 'BUFFERED' THEN '/tasks/buffered/' ELSE '/tasks/standard/' END || url_encoded(t.task)
    FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted), '/runs?tasks=' || url_encoded(wanted) || '&rootOnly=false')
$$;

CREATE OR REPLACE FUNCTION task_page(e environments, wanted text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('task', task_shown(e.id, wanted), 'currentVersion', current_version(e), 'alertsEnabled', false, 'canWriteTasks', true, 'canManageBilling', true, 'upgradeSessions', false, 'canWriteDeployments', false,
    'environmentId', e.id, 'queue', queue_row(q), 'queueFullName', q.name, 'queuedRunsPeriod', '30d', 'oldestQueuedAt', milliseconds(waiting.oldest), 'loadedAt', milliseconds(now()), 'environmentConcurrencyLimit', e.max_concurrency,
    'queueMetricIds', NULL, 'activity', CASE WHEN t.buffer IS NULL THEN runs_chart(e.id, wanted, asked) ELSE '{"data": [], "statuses": []}' END, 'runList', runs_page(e.id, f.filters || jsonb_build_object('tasks', wanted), 25),
    'queuedRuns', CASE WHEN waiting.oldest IS NOT NULL THEN runs_page(e.id, jsonb_strip_nulls(jsonb_build_object('queues', q.name, 'statuses', 'PENDING', 'period', '30d', 'sc', asked -> 'sc')), 25) END)
  FROM (SELECT COALESCE(jsonb_object_agg(k, v), '{}') AS filters FROM jsonb_each(asked) a (k, v) WHERE k = ANY ('{period,from,to,versions,sc}') OR k = 'bufferKey' AND EXISTS (SELECT 1 FROM worker_tasks b WHERE b.worker_id = current_worker(e.id) AND b.task = wanted AND b.buffer IS NOT NULL) OR k = ANY ('{cursor,direction}') AND COALESCE(asked ->> 'tab', 'runs') = 'runs') f
  LEFT JOIN worker_tasks t ON t.worker_id = current_worker(e.id) AND t.task = wanted LEFT JOIN queues q ON q.environment_id = e.id AND q.name = t.queue
  LEFT JOIN LATERAL (SELECT min(r.created_at) AS oldest FROM runs r WHERE r.environment_id = e.id AND r.queue = q.name AND r.status = 'QUEUED' AND r.finished_at IS NULL) waiting ON true
$$;

-- What the page of a buffered task adds: when its windows close, its runs over time by buffer key, and how many items they had. A
-- run no window made has one item. The chart keeps the eight keys with the most runs.
CREATE FUNCTION buffered_page(environment text, wanted text, asked jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH span AS (
    SELECT s.since, s.until, chart_step(s.since, s.until) AS step FROM (
      SELECT GREATEST(a.since, now() - interval '5 years') AS since, LEAST(a.until, now()) AS until
      FROM asked_since(CASE WHEN COALESCE(asked ->> 'period', asked ->> 'from', asked ->> 'to') IS NULL THEN asked || '{"period": "7d"}' ELSE asked END) a) s
  ), task AS (
    SELECT t.buffer, CAST(t.buffer ->> 'maxItems' AS integer) AS most FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted
  ), counted AS (
    SELECT extract(epoch FROM chart_bar(r.created_at, span.step)) AS bar, r.buffer ->> 'bufferKey' AS key, COALESCE(CAST(r.buffer ->> 'itemCount' AS integer), 1) AS items
    FROM span JOIN runs r ON r.environment_id = environment AND r.task = wanted AND r.created_at >= span.since AND r.created_at < span.until
    WHERE COALESCE(asked ->> 'bufferKey', '') = '' OR r.buffer ->> 'bufferKey' = asked ->> 'bufferKey'
  ), top AS (
    SELECT key, 'key' || (row_number() OVER (ORDER BY count(*) DESC, key COLLATE "C") - 1) AS field FROM counted WHERE key IS NOT NULL GROUP BY key ORDER BY count(*) DESC, key COLLATE "C" LIMIT 8
  ), named AS (
    SELECT c.bar, CASE WHEN COALESCE(asked ->> 'bufferKey', '') <> '' THEN 'runs' WHEN c.key IS NULL THEN 'none' ELSE COALESCE(top.field, 'other') END AS field, top.key FROM counted c LEFT JOIN top USING (key)
  ), series AS (
    SELECT field, CASE WHEN field LIKE 'key%' THEN min(key) END AS key, count(*) AS runs, CASE field WHEN 'other' THEN 8 WHEN 'none' THEN 9 WHEN 'runs' THEN 10 ELSE CAST(substr(field, 4) AS integer) END AS place FROM named GROUP BY field
  ), empty AS (
    SELECT COALESCE(jsonb_object_agg(field, 0), '{}') AS runs FROM series
  ), full_bars AS (
    SELECT bar, jsonb_object_agg(field, runs) AS runs FROM (SELECT bar, field, count(*) AS runs FROM named GROUP BY bar, field) g GROUP BY bar
  ), bars AS (
    SELECT b.at, empty.runs || COALESCE(f.runs, '{}') AS runs
    FROM span CROSS JOIN empty CROSS JOIN LATERAL generate_series(CAST(floor(extract(epoch FROM span.since) / span.step) AS bigint) * span.step, CAST(ceil(extract(epoch FROM span.until) / span.step) AS bigint) * span.step - span.step, span.step) b (at)
    LEFT JOIN full_bars f ON f.bar = b.at
  ), sizes AS (
    SELECT most, GREATEST(1, CAST(ceil(most / 10.0) AS integer)) AS width FROM task WHERE most > 0
  )
  SELECT jsonb_build_object('bufferConfig', (SELECT buffer FROM task),
    'runsActivity', jsonb_build_object('data', (SELECT COALESCE(jsonb_agg(jsonb_build_object('bucket', at * 1000) || runs ORDER BY at), '[]') FROM bars),
      'series', (SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', field, 'bufferKey', key, 'runs', runs)) ORDER BY place), '[]') FROM series)),
    'windowStats', (SELECT jsonb_build_object('items', COALESCE(sum(items), 0), 'runs', count(*), 'median', COALESCE(percentile_disc(0.5) WITHIN GROUP (ORDER BY items) FILTER (WHERE items > 0), 0)) FROM counted),
    'runSizes', (SELECT jsonb_build_object('maxItems', most, 'buckets', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object('from', low, 'to', LEAST(low + width - 1, most - 1), 'runs', (SELECT count(*) FROM counted WHERE items BETWEEN low AND LEAST(low + width - 1, most - 1))) ORDER BY low), '[]')
        FROM generate_series(1, most - 1, width) low) || jsonb_build_object('from', most, 'to', most, 'runs', (SELECT count(*) FROM counted WHERE items >= most))) FROM sizes))
$$;

-- What is left of an allowance that comes back in steps, by the name the host counts it under; all of it when nothing was spent.
CREATE FUNCTION allowance_shown(name text, description text, counted text, refill integer, per_ms integer, most integer) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
  whole_ms bigint := CAST(ceil(CAST(most AS numeric) / refill) AS bigint) * per_ms;
  spent bigint;
BEGIN
  -- In PL/pgSQL because the host makes this table: the migrations alone have none.
  SELECT GREATEST(0, l.hits - refill * GREATEST(0, (milliseconds(now()) - l.expires_at_ms + whole_ms) / per_ms)) INTO spent
  FROM blok_limits l WHERE l.limit_key = format('%s:%s/%s/%s', counted, most, refill, per_ms);
  RETURN jsonb_build_object('name', name, 'description', description, 'currentTokens', most - COALESCE(spent, 0),
    'config', jsonb_build_object('type', 'tokenBucket', 'refillRate', refill, 'interval', per_ms / 1000 || 's', 'maxTokens', most));
END
$$;
-- The limits of the API in an environment, as in `rateLimits` of blok.json and in workflows/buffers/add. A branch spends its parent's.
CREATE FUNCTION rate_limits_shown(e environments) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('api', allowance_shown('API rate limit', 'Rate limit for API requests (trigger, batch, etc.)', 'rateLimits:api:' || h.payer, 250, 10000, 750),
    'batch', allowance_shown('Batch rate limit', 'Rate limit for batch trigger operations', 'rateLimits:batch-items:' || h.payer, 2500, 10000, 7500),
    'buffer', allowance_shown('Buffered tasks ingest rate limit', 'Items added to buffered tasks, one token per item. Separate from the API rate limit.', 'buffer-items:' || e.id, 1000, 1000, 2000))
  FROM (SELECT left(encode(sha256(convert_to(COALESCE(e.parent_id, e.id), 'UTF8')), 'hex'), 32) AS payer) h
$$;

CREATE OR REPLACE FUNCTION limits_shown(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('isOnTopPlan', false, 'schedulePurchase', NULL, 'branchPurchase', NULL, 'rateLimits', rate_limits_shown(e),
    'quotas', json_build_object(
      'projects', json_build_object('name', 'Projects', 'description', 'Maximum number of projects in this organization', 'limit', o.max_projects,
        'currentUsage', (SELECT count(*) FROM projects x WHERE x.organization_id = o.id AND x.deleted_at IS NULL), 'source', 'default', 'isUpgradable', true),
      'batchProcessingConcurrency', json_build_object('name', 'Batch trigger processing concurrency', 'description', 'When you send a batch trigger, we convert it into individual runs in parallel. This is the maximum number of batches being converted into runs at once. It does not limit how many batch runs can be executing.',
        'limit', NULL, 'currentUsage', (SELECT count(*) FROM batches b WHERE b.environment_id = e.id AND b.status = 'PROCESSING'), 'source', 'default', 'canExceed', true, 'isUpgradable', true),
      'queueSize', json_build_object('name', 'Max queued runs', 'description', 'Maximum pending runs per individual queue in this environment', 'limit', NULL, 'currentUsage', 0, 'source', 'default', 'isUpgradable', true)),
    'features', json_build_object(
      'hasStagingEnvironment', json_build_object('name', 'Staging/Preview environments', 'description', 'Access to staging/preview environments for testing before production', 'enabled', EXISTS (SELECT 1 FROM environments x WHERE x.project_id = p.id AND x.type IN ('STAGING', 'PREVIEW'))),
      'support', json_build_object('name', 'Support level', 'description', 'Type of support available for your plan', 'enabled', true, 'value', 'Community'),
      'includedUsage', json_build_object('name', 'Included usage credits', 'description', 'Usage credits included with your plan each month', 'enabled', false, 'value', 0)),
    'planName', NULL, 'organizationId', o.id, 'canManageBilling', false, 'autoReloadPollIntervalMs', 5000)
  FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = p.organization_id WHERE e.id = environment
$$;

CREATE OR REPLACE FUNCTION test_task(environment text, wanted text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('triggerSource', trigger_source(t.trigger_source), 'buffer', t.buffer,
    'queue', (SELECT CAST(queue_shown(q.name) AS jsonb) || jsonb_build_object('id', q.id, 'paused', q.paused) FROM queues q WHERE q.environment_id = e.id AND q.name = COALESCE(t.queue, 'task/' || t.task)),
    'task', json_build_object('id', t.worker_id || '/' || t.task, 'taskIdentifier', t.task, 'filePath', t.file_path, 'friendlyId', t.task),
    'runs', (SELECT COALESCE(json_agg(json_build_object('id', substr(r.id, 5), 'queue', r.queue, 'friendlyId', r.id, 'taskIdentifier', r.task, 'createdAt', iso(r.created_at), 'status', run_status(r), 'payload', r.payload, 'payloadType', r.payload_type,
        'seedMetadata', r.metadata, 'seedMetadataType', r.metadata_type, 'runtimeEnvironmentId', r.environment_id, 'concurrencyKey', r.concurrency_key, 'maxAttempts', r.max_attempts, 'maxDurationInSeconds', r.max_duration_seconds,
        'machinePreset', r.machine, 'ttl', r.ttl, 'ttlSeconds', r.ttl_seconds, 'runTags', r.tags) ORDER BY r.created_at DESC, r.id DESC), '[]')
      FROM (SELECT * FROM runs x WHERE x.environment_id = e.id AND x.task = wanted AND x.created_at > now() - interval '30 days' ORDER BY x.created_at DESC, x.id DESC LIMIT 10) r
      WHERE r.payload_type IN ('application/json', 'application/super+json')),
    'latestVersions', (SELECT COALESCE(json_agg(v.version ORDER BY v.created_at DESC), '[]') FROM (SELECT w.version, w.created_at FROM workers w WHERE w.environment_id = e.id
      AND (e.type = 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM worker_tasks x WHERE x.worker_id = w.id AND x.task = wanted)) ORDER BY w.created_at DESC LIMIT 20) v),
    'currentVersion', CASE WHEN e.type <> 'DEVELOPMENT' THEN current_version(e) END, 'taskInCurrentVersion', e.type = 'DEVELOPMENT' OR t.worker_id = current_worker(e.id),
    'disableVersionSelection', e.type = 'DEVELOPMENT', 'allowArbitraryQueues', false, 'regions', project_regions(e.project_id),
    'taskRunTemplates', (SELECT COALESCE(json_agg(json_build_object('id', m.id, 'taskSlug', m.task, 'triggerSource', m.trigger_source, 'label', m.label, 'payload', m.payload, 'payloadType', m.payload_type,
        'metadata', m.options ->> 'metadata', 'metadataType', 'application/json', 'queue', m.options -> 'queue' ->> 'name', 'concurrencyKey', m.options ->> 'concurrencyKey', 'ttlSeconds', m.options -> 'ttl', 'maxAttempts', m.options -> 'maxAttempts',
        'maxDurationSeconds', m.options -> 'maxDuration', 'machinePreset', m.options ->> 'machine', 'tags', COALESCE(m.options -> 'tags', '[]'), 'projectId', m.project_id, 'organizationId', e.organization_id, 'createdAt', iso(m.created_at), 'updatedAt', iso(m.created_at)) ORDER BY m.created_at DESC), '[]')
      FROM (SELECT * FROM run_templates x WHERE x.project_id = e.project_id AND x.task = wanted AND x.trigger_source = trigger_source(t.trigger_source) ORDER BY x.created_at DESC LIMIT 50) m))
  FROM environments e CROSS JOIN LATERAL (SELECT x.* FROM worker_tasks x JOIN workers w ON w.id = x.worker_id WHERE w.environment_id = e.id AND x.task = wanted ORDER BY x.worker_id = current_worker(e.id) DESC, w.created_at DESC LIMIT 1) t
  WHERE e.id = environment AND upper(t.trigger_source) NOT IN ('AGENT', 'WEBHOOK')
$$;
