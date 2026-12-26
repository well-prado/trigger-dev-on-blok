-- Triggers that share a debounce key keep one delayed run and push it back. And a trigger that names a version is checked against what that version holds.
ALTER TABLE runs ADD COLUMN debounce jsonb, ADD COLUMN debounce_key text;
CREATE INDEX runs_debounced ON runs (environment_id, task, debounce_key) WHERE debounce_key IS NOT NULL AND execution_status IN ('DELAYED', 'RUN_CREATED');

-- The queues the code of a version declares, or uses by its tasks. Null for versions stored before this.
ALTER TABLE workers ADD COLUMN queues text[];

CREATE OR REPLACE FUNCTION store_worker(environment text, named text, about jsonb, tasks jsonb, can_run boolean) RETURNS workers LANGUAGE plpgsql AS $$
DECLARE
  made workers;
BEGIN
  INSERT INTO workers (environment_id, version, content_hash, sdk_version, cli_version, runtime, runtime_version, ready, webhooks, queues, created_at)
  VALUES (environment, named, about ->> 'contentHash', about ->> 'packageVersion', about ->> 'cliPackageVersion', about ->> 'runtime', about ->> 'runtimeVersion', can_run, CAST(about ->> 'webhooks' AS json),
    (SELECT array_agg(name) FROM jsonb_array_elements_text(about -> 'queues') q (name)), clock_timestamp())
  RETURNING * INTO made;
  INSERT INTO worker_tasks (worker_id, task, file_path, export_name, queue, limits, retry, max_duration_seconds, machine, ttl, ttl_seconds, trigger_source, schedule, buffer, agent, description, payload_schema, queue_config)
  SELECT made.id, t.id, t."filePath", t."exportName", t.queue, COALESCE(t.limits, '[]'), t.retry, t."maxDurationSeconds", t.machine, t.ttl, t."ttlSeconds", t."triggerSource", NULLIF(t.schedule, 'null'), NULLIF(t.buffer, 'null'), NULLIF(t.agent, 'null'), t.description, NULLIF(t."payloadSchema", 'null'), NULLIF(t."queueConfig", 'null')
  FROM jsonb_to_recordset(tasks) AS t (id text, "filePath" text, "exportName" text, queue text, limits jsonb, retry jsonb, "maxDurationSeconds" integer, machine text, ttl text, "ttlSeconds" integer, "triggerSource" text, schedule jsonb, buffer jsonb, agent jsonb, description text, "payloadSchema" jsonb, "queueConfig" jsonb);
  PERFORM sync_schedules(environment, made.id);
  PERFORM sync_webhooks(environment, made.id);
  IF about ->> 'prompts' <> '[]' THEN PERFORM store_prompts(environment, made.id, CAST(about ->> 'prompts' AS jsonb)); END IF;
  IF jsonb_typeof(about -> 'files') = 'array' THEN PERFORM store_files(made, about -> 'files'); END IF;
  RETURN made;
END
$$;

-- Why a run asked for cannot start; null when it can. A version is one it is held to, itself or by the name of its deployment.
CREATE FUNCTION trigger_problem(environment text, named text, region text, wanted_version text, deployment text, queue text, limits jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_variable
DECLARE
  held text := wanted_version;
  worker workers;
BEGIN
  IF held IS NULL AND deployment IS NOT NULL AND EXISTS (SELECT FROM environments e WHERE e.id = environment AND e.type <> 'DEVELOPMENT') THEN
    held := deployed_as(environment, deployment);
  END IF;
  IF held IS NOT NULL THEN
    SELECT * INTO worker FROM workers w WHERE w.environment_id = environment AND w.version = held;
    IF NOT FOUND THEN
      RETURN format('Version %s was not found in this environment', held);
    ELSIF COALESCE(queue, '') <> '' THEN
      IF NOT queue = ANY (worker.queues) THEN
        RETURN format('Specified queue ''%s'' not found or not associated with locked version ''%s''.', queue, held);
      END IF;
    ELSIF NOT EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = worker.id AND t.task = named) THEN
      RETURN format('Task ''%s'' not found on locked version ''%s''.', named, held);
    END IF;
  END IF;
  RETURN start_problem(environment, named, region, wanted_version, limits);
END
$$;

-- What a later trigger with the same key changes of the run it finds, when it asks for its own data to be used.
CREATE FUNCTION trailing_data(item jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN item #>> '{debounce,mode}' = 'trailing' THEN
    jsonb_build_object('payload', item -> 'payload', 'payloadType', item -> 'payloadType', 'tags', item -> 'tags')
    || CASE WHEN item ->> 'metadata' IS NULL THEN '{}' ELSE jsonb_build_object('metadata', item -> 'metadata', 'metadataType', item -> 'metadataType') END
    || jsonb_strip_nulls(jsonb_build_object('maxAttempts', item -> 'maxAttempts', 'maxDurationSeconds', item -> 'maxDurationSeconds', 'machine', item -> 'machine'))
  ELSE '{}' END
$$;

-- The items to make runs of, each with the delayed run that already holds its debounce key as `heldBy`. That run is pushed back,
-- never brought forward, and only while it stays inside the longest delay the trigger allows: past it, the key goes to a new run.
CREATE FUNCTION hold_debounced(environment text, batch text, items jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE
  every jsonb[];
  item jsonb;
  wanted jsonb;
  due timestamptz;
  mark text;
  made jsonb := '{}';
  place integer;
  r runs;
BEGIN
  SELECT array_agg(l.item ORDER BY CAST(l.item ->> 'index' AS integer)) INTO every
  FROM (SELECT value AS item FROM jsonb_array_elements(items) UNION ALL SELECT b.item FROM batch_items b WHERE b.batch_id = batch) l;
  -- Calls with one key go one after the other, and two lists take their keys in the same order.
  PERFORM pg_advisory_xact_lock(k.id) FROM (
    SELECT DISTINCT hashtextextended(concat_ws(chr(1), environment, e.item ->> 'task', e.item #>> '{debounce,key}'), 36) AS id
    FROM unnest(every) e (item) WHERE e.item #>> '{debounce,key}' IS NOT NULL ORDER BY id
  ) k;
  FOR n IN 1 .. COALESCE(array_length(every, 1), 0) LOOP
    item := every[n];
    wanted := item -> 'debounce';
    CONTINUE WHEN wanted ->> 'key' IS NULL OR item ->> 'errorCode' IS NOT NULL OR EXISTS (
      SELECT FROM idempotency_keys k WHERE k.environment_id = environment AND k.task = item ->> 'task' AND k.key = item ->> 'idempotencyKey' AND k.expires_at > now());
    due := date_trunc('second', now() + make_interval(secs => CAST(wanted ->> 'delaySeconds' AS integer)));
    mark := concat_ws(chr(1), item ->> 'task', wanted ->> 'key');
    place := CAST(made ->> mark AS integer);
    IF place IS NOT NULL THEN
      -- Its run is made by this same call: the first item becomes what the later ones ask for.
      every[place] := every[place] || trailing_data(item) || jsonb_build_object('delayedUntil', GREATEST(due, CAST(every[place] ->> 'delayedUntil' AS timestamptz)));
      every[n] := item || jsonb_build_object('heldBy', every[place] ->> 'id');
      CONTINUE;
    END IF;
    SELECT * INTO r FROM runs o WHERE o.environment_id = environment AND o.task = item ->> 'task' AND o.debounce_key = wanted ->> 'key' AND o.execution_status IN ('DELAYED', 'RUN_CREATED')
    ORDER BY o.created_at DESC LIMIT 1 FOR UPDATE;
    IF r.id IS NULL OR due > r.created_at + make_interval(secs => CAST(wanted ->> 'maxDelaySeconds' AS integer)) THEN
      UPDATE runs o SET debounce_key = NULL WHERE o.id = r.id;
      made := made || jsonb_build_object(mark, n);
      CONTINUE;
    END IF;
    IF due > r.delayed_until THEN
      UPDATE runs o SET delayed_until = due, expires_at = due + make_interval(secs => o.ttl_seconds), note = 'Delayed run was rescheduled to a future date',
        snapshot_id = CASE o.execution_status WHEN 'DELAYED' THEN new_id('snapshot_') ELSE o.snapshot_id END WHERE o.id = r.id;
    END IF;
    IF wanted ->> 'mode' = 'trailing' THEN
      UPDATE runs o SET payload = item ->> 'payload', payload_type = item ->> 'payloadType', tags = ARRAY(SELECT jsonb_array_elements_text(item -> 'tags')),
        metadata = COALESCE(item ->> 'metadata', o.metadata), metadata_type = CASE WHEN item ->> 'metadata' IS NULL THEN o.metadata_type ELSE item ->> 'metadataType' END,
        max_attempts = COALESCE(CAST(item ->> 'maxAttempts' AS integer), o.max_attempts), max_duration_seconds = COALESCE(CAST(item ->> 'maxDurationSeconds' AS integer), o.max_duration_seconds),
        machine = COALESCE(item ->> 'machine', o.machine), updated_at = now() WHERE o.id = r.id;
    END IF;
    every[n] := item || jsonb_build_object('heldBy', r.id);
  END LOOP;
  RETURN to_jsonb(every);
END
$$;

-- Makes the runs of a list, or of the items of a batch. An item whose idempotency key already made a run gets that run:
-- the key's row is locked by the insert, so two calls with one key at the same time make one run.
CREATE OR REPLACE FUNCTION start_runs(environment text, batch text, items jsonb) RETURNS TABLE (id text, "isCached" boolean, claims text) LANGUAGE plpgsql SET plan_cache_mode = force_generic_plan AS $$
#variable_conflict use_column
DECLARE
  listed_in text := batch;
BEGIN
  IF jsonb_path_exists(items, '$[*].debounce.key') OR batch IS NOT NULL AND EXISTS (SELECT FROM batch_items WHERE batch_id = batch AND item #>> '{debounce,key}' IS NOT NULL) THEN
    items := hold_debounced(environment, batch, items);
    listed_in := NULL;
  END IF;
  RETURN QUERY
  WITH source AS (
    SELECT i.* FROM (
      SELECT value AS item FROM jsonb_array_elements(items)
      UNION ALL
      SELECT item FROM batch_items WHERE batch_id = listed_in
    ) listed, jsonb_to_record(listed.item) AS i (
      index integer, id text, task text, payload text, "payloadType" text, metadata text, "metadataType" text,
      tags jsonb, queue text, "delayedUntil" timestamptz, ttl text, "ttlSeconds" integer, "maxAttempts" integer,
      "maxDurationSeconds" integer, "priorityMs" integer, "idempotencyKey" text, "idempotencyOptions" json, "idempotencyExpiresAt" timestamptz,
      "concurrencyKey" text, limits jsonb, machine text, "isTest" boolean, "parentRunId" text, "errorCode" text, "errorMessage" text, "lockedVersion" text, "externalDeploymentId" text,
      "scheduleId" text, "createdAt" timestamptz, "readyAt" timestamptz, traceparent text, "fromWorker" text, "asLink" text, waits boolean, region text,
      source text, "clientSource" text, buffer jsonb, "replayedFrom" text, "bulkAction" text, debounce jsonb, "heldBy" text
    )
  ), claimed AS (
    INSERT INTO idempotency_keys AS k (environment_id, task, key, run_id, expires_at)
    SELECT DISTINCT ON (task, "idempotencyKey") environment, task, "idempotencyKey", id, "idempotencyExpiresAt"
    FROM source WHERE "idempotencyKey" IS NOT NULL AND "heldBy" IS NULL
    ORDER BY task, "idempotencyKey", index
    ON CONFLICT (environment_id, task, key) DO UPDATE SET
      run_id = CASE WHEN k.expires_at <= now() THEN excluded.run_id ELSE k.run_id END,
      expires_at = CASE WHEN k.expires_at <= now() THEN excluded.expires_at ELSE k.expires_at END
    RETURNING task, key, run_id
  ), chosen AS (
    SELECT s.*, COALESCE(s."heldBy", c.run_id, s.id) AS run_id, CASE WHEN NOT p.as_link THEN split_part(p.sent_from, '-', 2) END AS trace_id, split_part(p.sent_from, '-', 3) AS parent_span_id,
      COALESCE(s."errorCode", CASE WHEN problem IS NOT NULL THEN 'BATCH_ITEM_COULD_NOT_TRIGGER' END) AS code, problem,
      COALESCE(s."parentRunId", b.parent_run_id) AS started_by, COALESCE(s.waits, b.resume_parent, false) AS is_waited
    FROM source s LEFT JOIN claimed c ON c.task = s.task AND c.key = s."idempotencyKey"
    LEFT JOIN batches b ON b.id = batch
    CROSS JOIN LATERAL (SELECT CASE WHEN s."errorCode" IS NULL AND s."heldBy" IS NULL THEN trigger_problem(environment, s.task, s.region, s."lockedVersion", s."externalDeploymentId", s.queue, NULLIF(s.limits, 'null')) END AS problem) w
    CROSS JOIN LATERAL (SELECT COALESCE(sent_from(s.traceparent, s."fromWorker"), b.traceparent), COALESCE(b.as_link, s."asLink" = '1', false)) p (sent_from, as_link)
  ), made AS (
    INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload, payload_type, metadata, metadata_type, tags,
      queue, concurrency_key, limits, priority_ms, ready_at, delayed_until, ttl, ttl_seconds, expires_at, locked_version, max_attempts,
      max_duration_seconds, machine, is_test, trigger_function, idempotency_key, idempotency_options, parent_id, root_id, depth, batch_id, error, schedule_id, region, created_at, trace_id, parent_span_id, external_deployment_id,
      trigger_source, root_trigger_source, task_kind, buffer, replayed_from, bulk_actions, debounce, debounce_key)
    SELECT c.id, e.id, c.task, CASE WHEN c.code IS NOT NULL THEN 'FINISHED' WHEN held.named IS NOT NULL AND held.version IS NULL THEN 'RUN_CREATED' WHEN c."delayedUntil" IS NULL THEN 'QUEUED' ELSE 'DELAYED' END,
      'SYSTEM_FAILURE', CASE WHEN c.code IS NOT NULL THEN 'The batch item could not start a run' WHEN held.named IS NOT NULL AND held.version IS NULL THEN 'Run is waiting for a deployment of ''' || held.named || '''' WHEN old.id IS NOT NULL THEN 'Run was replayed' ELSE 'Run was triggered' END,
      c.payload, c."payloadType", c.metadata, c."metadataType", ARRAY(SELECT jsonb_array_elements_text(c.tags)),
      COALESCE(c.queue, t.queue, 'task/' || c.task), c."concurrencyKey", choose_limits(COALESCE(t.limits, '[]'), NULLIF(c.limits, 'null')), c."priorityMs", COALESCE(c."readyAt", now()) - make_interval(secs => c."priorityMs" / 1000.0), c."delayedUntil",
      life.ttl, life.seconds, COALESCE(c."delayedUntil", now()) + make_interval(secs => life.seconds), held.version, c."maxAttempts",
      c."maxDurationSeconds", c.machine, c."isTest", CASE WHEN batch IS NULL THEN 'trigger' ELSE 'batchTrigger' END,
      c."idempotencyKey", CASE WHEN json_typeof(c."idempotencyOptions") = 'object' THEN c."idempotencyOptions" END, parent.id, COALESCE(parent.root_id, parent.id), COALESCE(parent.depth + 1, 0), batch,
      CASE WHEN c.code IS NOT NULL THEN json_build_object('type', 'INTERNAL_ERROR', 'code', c.code, 'message', COALESCE(c."errorMessage", c.problem)) END, c."scheduleId",
      CASE WHEN e.type <> 'DEVELOPMENT' THEN COALESCE(NULLIF(c.region, ''), usual.region) END, COALESCE(c."createdAt", now()),
      COALESCE(c.trace_id, new_id('')), COALESCE(c.parent_span_id, old.span_id), held.named,
      began.source, COALESCE(parent.root_trigger_source, began.source), COALESCE(t.trigger_source, 'STANDARD'),
      -- A window that goes again tells of the first one, and one that had no run closes now.
      CASE WHEN c.code IS NULL AND c."payloadType" = 'application/x-trigger-buffer+json' THEN
        COALESCE(c.buffer, old.buffer, jsonb_build_object('closeReason', 'direct', 'firstItemAt', milliseconds(now()), 'closedAt', milliseconds(now()))) || jsonb_build_object('itemCount', json_array_length(CAST(c.payload AS json) -> 'items')) END,
      old.id, array_remove(ARRAY[c."bulkAction"], NULL), NULLIF(c.debounce, 'null'), c.debounce ->> 'key'
    FROM chosen c
    LEFT JOIN batches b ON b.id = batch
    JOIN environments e ON e.id = environment
    CROSS JOIN (SELECT default_region(environment) AS region OFFSET 0) usual
    -- The version it is held to, itself or by the name of its deployment. In development there is only the one that runs.
    CROSS JOIN LATERAL (SELECT CASE WHEN c."lockedVersion" IS NULL AND e.type <> 'DEVELOPMENT' THEN c."externalDeploymentId" END AS named OFFSET 0) asked
    CROSS JOIN LATERAL (SELECT asked.named, COALESCE(c."lockedVersion", deployed_as(e.id, asked.named)) AS version OFFSET 0) held
    -- What the code of the task says, in the version asked for or else the current one.
    LEFT JOIN worker_tasks t ON t.worker_id = worker_for(e.id, held.version) AND t.task = c.task
    -- A development run nobody takes ends after 10 minutes.
    CROSS JOIN LATERAL (
      -- A time of 0 asks for none, not even the one of its task.
      SELECT NULLIF(COALESCE(c.ttl, t.ttl, CASE WHEN e.type = 'DEVELOPMENT' THEN '10m' END), '0') AS ttl,
        CASE WHEN c.ttl IS NOT NULL THEN c."ttlSeconds" WHEN t.ttl IS NOT NULL THEN t.ttl_seconds WHEN e.type = 'DEVELOPMENT' THEN 600 END AS seconds
    ) life
    LEFT JOIN runs parent ON parent.id = c.started_by AND parent.environment_id = e.id
    LEFT JOIN runs old ON old.id = c."replayedFrom"
    -- A caller may only say it is one of these.
    CROSS JOIN LATERAL (SELECT COALESCE(c.source, CASE WHEN COALESCE(c."fromWorker", '') <> '' THEN 'sdk' WHEN c."clientSource" IN ('sdk', 'cli', 'mcp') THEN c."clientSource" END, b.source, 'api') AS source) began
    WHERE c.run_id = c.id
  ), reused AS (
    -- Whoever waits for a run that was already there sees the wait in its own trace.
    INSERT INTO run_events (environment_id, trace_id, span_id, parent_id, run_id, kind, level, message, started_ns, is_partial, is_error, properties, style, waits_for, waiting)
    SELECT environment, c.trace_id, n.span_id, CASE part WHEN 1 THEN c.parent_span_id ELSE n.first_id END, c.run_id, CASE part WHEN 1 THEN 'SERVER' ELSE 'INTERNAL' END, 'TRACE',
      CASE part WHEN 1 THEN c.task || CASE WHEN c."heldBy" IS NULL THEN ' (cached)' ELSE ' (debounced)' END
        ELSE CASE WHEN c."heldBy" IS NULL THEN 'There''s an existing run for idempotencyKey: ' || c."idempotencyKey" ELSE 'Debounced: using existing run with key "' || (c.debounce ->> 'key') || '"' END END, nanoseconds(now()),
      part = 1 AND r.execution_status IS DISTINCT FROM 'FINISHED', part = 1 AND r.execution_status = 'FINISHED' AND r.status <> 'COMPLETED',
      CASE part WHEN 1 THEN json_build_object('$original_run_id', c.run_id) END,
      json_build_object('icon', CASE part WHEN 1 THEN 'task-cached' ELSE 'play' END), CASE part WHEN 1 THEN c.run_id END, c.started_by
    FROM chosen c LEFT JOIN runs r ON r.id = c.run_id
    CROSS JOIN LATERAL (SELECT left(new_id(''), 16) AS first_id, left(new_id(''), 16) AS second_id WHERE c.run_id <> c.id) i
    CROSS JOIN LATERAL (VALUES (1, i.first_id, i.first_id), (2, i.second_id, i.first_id)) n (part, span_id, first_id)
    WHERE c.trace_id IS NOT NULL AND c.is_waited
  ), linked AS (
    UPDATE batch_items b SET run_id = c.run_id FROM chosen c WHERE b.batch_id = batch AND b.index = c.index
  )
  SELECT run_id AS id, run_id <> id AND "heldBy" IS NULL AS "isCached",
    CAST(json_build_object('sub', environment, 'pub', true,
      'scopes', json_build_array('read:runs:' || run_id, 'write:inputStreams:' || run_id)) AS text) AS claims
  FROM chosen ORDER BY index;
END
$$;

-- Whose development environment it is; null for the others.
CREATE FUNCTION environment_user(environment text) RETURNS text LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN (SELECT CASE WHEN m.id IS NULL THEN 'Deleted' ELSE p.name END FROM environments e
    LEFT JOIN organization_members m ON m.id = e.member_id LEFT JOIN dashboard_people p ON p.user_id = m.user_id
    WHERE e.id = environment AND e.type = 'DEVELOPMENT');
END
$$;

CREATE OR REPLACE FUNCTION run_listed(r runs, environment_slug text, version text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT joined_members(run_summary(r, version, false), present_members(json_build_object('env', json_strip_nulls(json_build_object('id', r.environment_id, 'name', environment_slug, 'user', environment_user(r.environment_id))),
    'metadata', shown_value(r.metadata, r.metadata_type), 'taskKind', r.task_kind)))
$$;

CREATE OR REPLACE FUNCTION schedule_facts(s schedules, environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', s.id, 'type', s.type, 'task', s.task, 'active', s.active, 'key', s.key, 'ownKey', s.own_key, 'externalId', s.external_id,
    'cron', s.cron, 'description', s.description, 'timezone', s.timezone, 'windowSeconds', s.window_seconds, 'windowPercent', s.window_percent,
    'environmentId', environment, 'environments', (
      SELECT json_agg(json_strip_nulls(json_build_object('id', e.id, 'type', e.type, 'slug', e.slug, 'userName', environment_user(e.id))) ORDER BY i.created_at, e.id)
      FROM schedule_instances i JOIN environments e ON e.id = i.environment_id WHERE i.schedule_id = s.id
    ))
$$;
