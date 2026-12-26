-- Texts Postgres cannot keep, inside payloads, and calls that wait for one key at the same instant.

-- A payload may hold what JSON can write and Postgres cannot keep as text, and asking for a member of an object fails at one, however
-- deep: one such run was enough for its whole list to answer 500. Half of a pair (`\ud83d` alone, a text cut in the middle of an emoji)
-- is shown as the sign for a lost character. A NUL is asked for with another in its place, which is put back in what is found: a code
-- point for private use, with capitals no serializer writes.
CREATE FUNCTION paired(written text) RETURNS text LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  IF written ~* '\\ud[89a-f]' THEN
    written := regexp_replace(written, '(?<!\\)((\\\\)*)\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F])', '\1\\ufffd', 'g');
    written := regexp_replace(written, '(?<!\\u[dD][89abAB][0-9a-fA-F]{2})(?<!\\)((\\\\)*)\\u[dD][c-fC-F][0-9a-fA-F]{2}', '\1\\ufffd', 'g');
  END IF;
  RETURN written;
END
$$;

CREATE FUNCTION members(o json) RETURNS TABLE (key text, value json) LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
DECLARE
  written text := paired(CAST(o AS text));
BEGIN
  IF strpos(written, '\u0000') > 0 THEN
    RETURN QUERY SELECT m.key, CAST(replace(CAST(m.value AS text), '\uF8D0', '\u0000') AS json) FROM json_each(CAST(replace(written, '\u0000', '\uF8D0') AS json)) m;
  ELSE
    RETURN QUERY SELECT m.key, m.value FROM json_each(CAST(written AS json)) m;
  END IF;
END
$$;

-- An output as the analytics take it, where a NUL is a lost character too. One with a NUL stopped the copy of every run after it.
CREATE OR REPLACE FUNCTION plain_json(said text, type text) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  IF said IS NULL OR type NOT IN ('application/json', 'application/super+json') OR NOT is_json(said) THEN RETURN NULL; END IF;
  said := paired(said);
  IF strpos(said, '\u0000') > 0 THEN said := regexp_replace(said, '(?<!\\)((\\\\)*)\\u0000', '\1\\ufffd', 'g'); END IF;
  RETURN CASE type WHEN 'application/json' THEN CAST(said AS json) ELSE CAST(said AS json) -> 'json' END;
END
$$;

CREATE OR REPLACE FUNCTION present_members(o json) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CAST('{' || COALESCE(string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ','), '') || '}' AS json)
  FROM members(o) WHERE json_typeof(value) <> 'null'
  );
END
$$;

CREATE OR REPLACE FUNCTION joined_members(a json, b json) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CAST('{' || string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ',') || '}' AS json)
  FROM (SELECT * FROM members(a) UNION ALL SELECT * FROM members(b)) m
  );
END
$$;

CREATE OR REPLACE FUNCTION shown_value(data text, type text) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE type
    WHEN 'application/json' THEN CAST(data AS json)
    WHEN 'application/super+json' THEN (SELECT value FROM members(CAST(data AS json)) WHERE key = 'json')
    -- Only where it is; who shows it signs an address for it.
    WHEN 'application/store' THEN NULL
    -- The items of a window, each in its own type.
    WHEN 'application/x-trigger-buffer+json' THEN (SELECT COALESCE(json_agg(CASE WHEN i ->> 'dataType' = 'application/store' THEN to_json('[stored item: ' || (i ->> 'data') || ']') ELSE shown_value(i ->> 'data', i ->> 'dataType') END ORDER BY place), '[]')
      FROM json_array_elements(CAST(data AS json) -> 'items') WITH ORDINALITY AS l (i, place))
    ELSE to_json(data)
  END
  );
END
$$;

-- A run another call is still making is not seen yet: what is told of the wait for it says it goes on, and not wrong (it was null, and refused).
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
      part = 1 AND r.execution_status IS DISTINCT FROM 'FINISHED', COALESCE(part = 1 AND r.execution_status = 'FINISHED' AND r.status <> 'COMPLETED', false),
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
