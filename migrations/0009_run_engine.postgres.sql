-- The rules of a run's life. They live beside the data so that every statement that moves a run follows them.

-- Every move a run may make. FINISHED has none.
CREATE FUNCTION may_move(here text, there text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT there = ANY (CASE here
    WHEN 'RUN_CREATED' THEN ARRAY['DELAYED', 'QUEUED', 'FINISHED']
    WHEN 'DELAYED' THEN ARRAY['DELAYED', 'QUEUED', 'FINISHED']
    -- Back to RUN_CREATED: no worker has its task yet.
    WHEN 'QUEUED' THEN ARRAY['PENDING_EXECUTING', 'RUN_CREATED', 'FINISHED']
    WHEN 'PENDING_EXECUTING' THEN ARRAY['EXECUTING', 'QUEUED', 'PENDING_CANCEL', 'FINISHED']
    -- To itself: the next attempt starts in the same process.
    WHEN 'EXECUTING' THEN ARRAY['EXECUTING', 'EXECUTING_WITH_WAITPOINTS', 'QUEUED', 'PENDING_CANCEL', 'FINISHED']
    WHEN 'EXECUTING_WITH_WAITPOINTS' THEN ARRAY['EXECUTING_WITH_WAITPOINTS', 'EXECUTING', 'SUSPENDED', 'QUEUED', 'PENDING_CANCEL', 'FINISHED']
    WHEN 'SUSPENDED' THEN ARRAY['QUEUED', 'FINISHED']
    -- The worker says it stopped, or never answers.
    WHEN 'PENDING_CANCEL' THEN ARRAY['FINISHED']
    ELSE ARRAY[]::text[]
  END)
$$;

-- The runner drops a snapshot whose id sorts before the one it holds, so the ids of a run grow: a count, then a random part.
CREATE FUNCTION next_snapshot_id(last text) RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT new_id('snapshot_' || lpad(to_hex(COALESCE(CAST(CAST('x' || substr(last, 10, 8) AS bit(32)) AS integer), 0) + 1), 8, '0'))
$$;

-- Whether a run waits for a deployment of the name it asked for.
CREATE FUNCTION is_parked(r runs) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT r.execution_status = 'RUN_CREATED' AND r.external_deployment_id IS NOT NULL AND r.locked_version IS NULL
$$;

CREATE FUNCTION check_run_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.snapshot_id = OLD.snapshot_id THEN
      IF NEW.execution_status <> OLD.execution_status OR NEW.status <> OLD.status THEN
        RAISE EXCEPTION 'run % changed its state without a new snapshot', OLD.id USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.execution_status = 'DELAYED' THEN
        NEW.due_at := NEW.delayed_until;
      END IF;
      RETURN NEW;
    END IF;
    IF NOT may_move(OLD.execution_status, NEW.execution_status) THEN
      RAISE EXCEPTION 'run % cannot move from % to %', OLD.id, OLD.execution_status, NEW.execution_status USING ERRCODE = 'check_violation';
    END IF;
    NEW.updated_at := now();
    NEW.snapshot_id := next_snapshot_id(OLD.snapshot_id);
  ELSE
    NEW.snapshot_id := next_snapshot_id(NULL);
  END IF;

  NEW.status := CASE NEW.execution_status
    WHEN 'RUN_CREATED' THEN 'PENDING_VERSION'
    WHEN 'DELAYED' THEN 'DELAYED'
    WHEN 'QUEUED' THEN 'QUEUED'
    WHEN 'PENDING_EXECUTING' THEN 'DEQUEUED'
    WHEN 'SUSPENDED' THEN 'WAITING'
    WHEN 'PENDING_CANCEL' THEN 'CANCELED'
    WHEN 'FINISHED' THEN CASE WHEN TG_OP = 'UPDATE' AND OLD.execution_status = 'PENDING_CANCEL' THEN 'CANCELED' ELSE NEW.status END
    ELSE 'EXECUTING'
  END;
  IF NEW.execution_status = 'FINISHED' THEN
    IF NEW.status NOT IN ('COMPLETED', 'CANCELED', 'FAILED', 'CRASHED', 'SYSTEM_FAILURE', 'EXPIRED', 'TIMED_OUT') THEN
      RAISE EXCEPTION 'run % cannot end as %', NEW.id, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    NEW.finished_at := now();
  END IF;
  IF NEW.execution_status IN ('EXECUTING', 'FINISHED') THEN
    NEW.checkpoint := NULL;
  END IF;
  NEW.due_at := CASE NEW.execution_status
    WHEN 'DELAYED' THEN NEW.delayed_until
    -- A TTL counts only until the first start.
    WHEN 'RUN_CREATED' THEN CASE WHEN is_parked(NEW) THEN LEAST(NEW.expires_at, GREATEST(NEW.delayed_until, NEW.created_at) + interval '1 hour') ELSE NEW.expires_at END
    WHEN 'QUEUED' THEN CASE WHEN NEW.started_at IS NULL THEN NEW.expires_at END
    WHEN 'PENDING_EXECUTING' THEN now() + interval '60 seconds'
    WHEN 'PENDING_CANCEL' THEN now() + interval '60 seconds'
    WHEN 'EXECUTING' THEN now() + interval '5 minutes'
    WHEN 'EXECUTING_WITH_WAITPOINTS' THEN now() + interval '5 minutes'
  END;
  RETURN NEW;
END
$$;
CREATE TRIGGER check_run_move BEFORE INSERT OR UPDATE ON runs FOR EACH ROW EXECUTE FUNCTION check_run_move();

CREATE FUNCTION nanoseconds(at timestamptz) RETURNS bigint LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN CAST(floor(extract(epoch FROM at) * 1000) AS bigint) * 1000000;
END
$$;

-- The span a call came from, when the code of a run made it. A traceparent of anybody else is of a trace that is not here.
CREATE FUNCTION sent_from(traceparent text, worker text) RETURNS text LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (SELECT traceparent WHERE worker <> '' AND traceparent ~ '^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$');
END
$$;

-- Adds a failed attempt to the trace of its run: the wait before the next one and, when its worker died, the error that
-- ends the spans it left open.
CREATE FUNCTION note_retry(r runs, old_machine text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO run_events (environment_id, trace_id, span_id, parent_id, run_id, kind, level, message, started_ns, duration_ns, properties, style)
  SELECT r.environment_id, r.trace_id, left(new_id(''), 16), r.span_id, r.id, 'INTERNAL', 'TRACE',
    'Retry #' || r.failed_attempt || ' delay' || CASE WHEN r.machine IS DISTINCT FROM old_machine THEN ' after OOM' ELSE '' END,
    nanoseconds(now()), GREATEST(nanoseconds(r.ready_at) - nanoseconds(now()), 0),
    json_strip_nulls(json_build_object('retryAt', iso(r.ready_at), 'nextMachine', CASE WHEN r.machine IS DISTINCT FROM old_machine THEN r.machine END)),
    json_build_object('icon', 'play')
  WHERE r.ready_at > now() OR r.machine IS DISTINCT FROM old_machine;
  INSERT INTO run_events (environment_id, trace_id, span_id, run_id, kind, level, message, started_ns, is_partial, events)
  SELECT r.environment_id, r.trace_id, r.span_id, r.id, 'UNSPECIFIED', 'TRACE', r.task, nanoseconds(r.created_at), true,
    json_build_array(json_build_object('name', 'attempt_failed', 'time', iso(now()), 'error', r.lost_error, 'attemptNumber', r.failed_attempt, 'runId', r.id))
  WHERE r.lost_error IS NOT NULL
$$;

CREATE FUNCTION after_run_move() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item record;
BEGIN
  INSERT INTO run_snapshots (id, run_id, execution_status, description, attempt)
  VALUES (NEW.snapshot_id, NEW.id, NEW.execution_status, NEW.note, NEW.attempt);

  -- The waits of an attempt end with it: left open, they would hold the next one. They stay, for a waitpoint names the runs that waited for it.
  IF NEW.execution_status IN ('FINISHED', 'PENDING_CANCEL') OR NEW.execution_status = 'QUEUED' AND TG_OP = 'UPDATE' AND OLD.execution_status = 'EXECUTING_WITH_WAITPOINTS' THEN
    UPDATE run_waits SET resumed_in = 'never' WHERE run_id = NEW.id AND resumed_in IS NULL;
  END IF;

  -- What ended the wait of a suspended run stays with it until it goes on.
  IF TG_OP = 'UPDATE' AND OLD.checkpoint IS NOT NULL AND OLD.execution_status IN ('QUEUED', 'PENDING_EXECUTING')
    AND (NEW.checkpoint IS NOT NULL OR NEW.execution_status = 'EXECUTING') THEN
    UPDATE run_waits SET resumed_in = NEW.snapshot_id WHERE run_id = NEW.id AND resumed_in = OLD.snapshot_id;
  END IF;

  IF NEW.status = 'CANCELED' AND NEW.execution_status = 'FINISHED' THEN
    INSERT INTO run_cancellations (run_id)
    SELECT id FROM runs WHERE parent_id = NEW.id AND execution_status NOT IN ('PENDING_CANCEL', 'FINISHED')
    ON CONFLICT DO NOTHING;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.failed_attempt <> OLD.failed_attempt THEN
    PERFORM note_retry(NEW, OLD.machine);
  END IF;

  IF NEW.execution_status = 'FINISHED' THEN
    IF NEW.idempotency_key IS NOT NULL AND NEW.status NOT IN ('COMPLETED', 'CANCELED') THEN
      DELETE FROM idempotency_keys WHERE environment_id = NEW.environment_id AND task = NEW.task AND key = NEW.idempotency_key AND run_id = NEW.id;
    END IF;
    UPDATE waitpoints w SET completed_at = now(), output = o.output, output_type = o.type, output_is_error = NEW.status <> 'COMPLETED'
    FROM run_outcome(NEW) o WHERE w.run_id = NEW.id AND w.completed_at IS NULL;
    FOR item IN SELECT batch_id, CAST(count(*) AS integer) AS ended FROM batch_items WHERE run_id = NEW.id GROUP BY batch_id ORDER BY batch_id LOOP
      PERFORM end_batch_items(item.batch_id, item.ended);
    END LOOP;
    PERFORM continue_session(NEW);
  END IF;
  RETURN NULL;
END
$$;

-- What a run gives to whoever waits for it.
CREATE FUNCTION run_outcome(r runs, OUT output text, OUT type text) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN r.status = 'COMPLETED' THEN r.output ELSE CAST(COALESCE(r.error, json_build_object('type', 'INTERNAL_ERROR', 'code', 'UNSPECIFIED_ERROR')) AS text) END,
    CASE WHEN r.status = 'COMPLETED' THEN COALESCE(r.output_type, 'application/json') ELSE 'application/json' END
$$;

CREATE FUNCTION end_batch_items(batch text, ended integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE batches SET open_count = open_count - ended, updated_at = now(), status = CASE WHEN open_count = ended THEN 'COMPLETED' ELSE status END
  WHERE id = batch;
  UPDATE waitpoints w SET completed_at = now(), output = 'Batch waitpoint completed', output_type = 'application/json'
  FROM batches b WHERE b.id = batch AND b.open_count = 0 AND w.batch_id = b.id AND w.completed_at IS NULL;
END
$$;

CREATE TRIGGER after_run_made AFTER INSERT ON runs FOR EACH ROW EXECUTE FUNCTION after_run_move();
CREATE TRIGGER after_run_moved AFTER UPDATE ON runs FOR EACH ROW WHEN (OLD.snapshot_id <> NEW.snapshot_id) EXECUTE FUNCTION after_run_move();

-- Lets a waiting run go on once nothing holds it. Whoever completes a waitpoint and whoever adds one both lock the run
-- first and read the waitpoints after it, so one of them always sees the other's work.
CREATE FUNCTION continue_run(waiting text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  state text;
  resumed text;
BEGIN
  SELECT execution_status INTO state FROM runs WHERE id = waiting FOR NO KEY UPDATE;
  IF state NOT IN ('EXECUTING_WITH_WAITPOINTS', 'SUSPENDED') OR EXISTS (
    SELECT 1 FROM run_waits w JOIN waitpoints p ON p.id = w.waitpoint_id
    WHERE w.run_id = waiting AND w.resumed_in IS NULL AND p.completed_at IS NULL
  ) THEN
    RETURN;
  END IF;
  -- A suspended run keeps its place, so it goes before the runs queued after it.
  UPDATE runs SET snapshot_id = DEFAULT, execution_status = CASE state WHEN 'SUSPENDED' THEN 'QUEUED' ELSE 'EXECUTING' END,
    note = CASE state WHEN 'SUSPENDED' THEN 'Run was QUEUED, because all waitpoints are completed' ELSE 'Run was continued, whilst still executing.' END
  WHERE id = waiting RETURNING snapshot_id INTO resumed;
  UPDATE run_waits SET resumed_in = resumed WHERE run_id = waiting AND resumed_in IS NULL;
END
$$;

CREATE FUNCTION after_waitpoint_completed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM continue_run(w.run_id) FROM (
    SELECT DISTINCT run_id FROM run_waits WHERE waitpoint_id = NEW.id AND resumed_in IS NULL ORDER BY run_id
  ) w;
  RETURN NULL;
END
$$;
CREATE TRIGGER after_waitpoint_completed AFTER UPDATE ON waitpoints FOR EACH ROW
  WHEN (OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL) EXECUTE FUNCTION after_waitpoint_completed();

-- Makes an executing run wait for a waitpoint; false when the run is not executing. Already completed: it goes on at once.
CREATE FUNCTION block_run(waiting text, waitpoint text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  -- Whoever is completing it right now ends first, or waits for this wait to be stored.
  PERFORM 1 FROM waitpoints WHERE id = waitpoint FOR SHARE;
  UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'EXECUTING_WITH_WAITPOINTS', note = 'Run was blocked by a waitpoint.'
  WHERE id = waiting AND execution_status IN ('EXECUTING', 'EXECUTING_WITH_WAITPOINTS');
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO run_waits (run_id, waitpoint_id) VALUES (waiting, waitpoint);
  PERFORM continue_run(waiting);
  RETURN true;
END
$$;

-- Makes a run wait for the end of another, which may have ended already.
CREATE FUNCTION wait_for_run(waiting text, child text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  waitpoint text;
BEGIN
  PERFORM 1 FROM runs WHERE id = child FOR SHARE;
  INSERT INTO waitpoints (environment_id, type, run_id, completed_at, output, output_type, output_is_error)
  SELECT r.environment_id, 'RUN', r.id, r.finished_at, CASE WHEN r.finished_at IS NOT NULL THEN o.output END,
    CASE WHEN r.finished_at IS NOT NULL THEN o.type END, r.finished_at IS NOT NULL AND r.status <> 'COMPLETED'
  FROM runs r, run_outcome(r) o WHERE r.id = child
  -- Writing the row it found makes the insert return it.
  ON CONFLICT (run_id) DO UPDATE SET run_id = excluded.run_id
  RETURNING id INTO waitpoint;
  RETURN block_run(waiting, waitpoint);
END
$$;

CREATE FUNCTION wait_for_batch(waiting text, batch text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  waitpoint text;
BEGIN
  PERFORM 1 FROM batches WHERE id = batch FOR SHARE;
  INSERT INTO waitpoints (environment_id, type, batch_id, completed_at, output, output_type)
  SELECT environment_id, 'BATCH', id, CASE WHEN open_count = 0 THEN now() END, 'Batch waitpoint completed', 'application/json' FROM batches WHERE id = batch
  ON CONFLICT (batch_id) DO UPDATE SET batch_id = excluded.batch_id
  RETURNING id INTO waitpoint;
  RETURN block_run(waiting, waitpoint);
END
$$;

-- Counts the items of a sealed batch whose run was there before it and has already ended.
CREATE FUNCTION count_ended_items(batch text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  ended integer;
BEGIN
  PERFORM 1 FROM runs WHERE id IN (SELECT run_id FROM batch_items WHERE batch_id = batch) ORDER BY id FOR SHARE;
  SELECT count(*) INTO ended FROM batch_items i JOIN runs r ON r.id = i.run_id WHERE i.batch_id = batch AND r.execution_status = 'FINISHED';
  IF ended > 0 THEN
    PERFORM end_batch_items(batch, ended);
  END IF;
END
$$;

-- Cancels the runs that have not ended. One with a worker stays PENDING_CANCEL until the worker says it stopped,
-- unless there is no worker to say it. Gives back how many it canceled.
CREATE FUNCTION cancel_runs(ids text[], reason text, worker_gone boolean) RETURNS integer LANGUAGE sql AS $$
  WITH target AS (
    SELECT id, NOT worker_gone AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS') AS going
    FROM runs WHERE id = ANY (ids) AND execution_status <> 'FINISHED' AND (worker_gone OR execution_status <> 'PENDING_CANCEL')
    ORDER BY id FOR NO KEY UPDATE
  ), moved AS (
    UPDATE runs r SET snapshot_id = DEFAULT, execution_status = CASE WHEN going THEN 'PENDING_CANCEL' ELSE 'FINISHED' END, status = 'CANCELED',
      note = CASE WHEN going THEN 'Run was cancelled' ELSE 'Run was cancelled, not finished' END,
      error = COALESCE(r.error, json_build_object('type', 'STRING_ERROR', 'raw', reason))
    FROM target t WHERE r.id = t.id RETURNING 1
  )
  SELECT CAST(count(*) AS integer) FROM moved
$$;

-- The messages of the engine's API, whose ids come both with and without their kind in front.
CREATE FUNCTION snapshot_message(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(r.snapshot_id, 10), 'friendlyId', r.snapshot_id, 'executionStatus', r.execution_status,
    'description', r.note, 'createdAt', iso(r.updated_at))
$$;

CREATE FUNCTION run_message(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(r.id, 5), 'friendlyId', r.id, 'attemptNumber', r.attempt, 'status', CASE r.status
    WHEN 'COMPLETED' THEN 'COMPLETED_SUCCESSFULLY' WHEN 'FAILED' THEN 'COMPLETED_WITH_ERRORS' WHEN 'QUEUED' THEN 'PENDING'
    WHEN 'WAITING' THEN 'WAITING_TO_RESUME' ELSE r.status END)
$$;

CREATE FUNCTION trace_message(r runs) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('external', json_build_object(), 'traceparent', '00-' || r.trace_id || '-' || r.span_id || '-01')
$$;

CREATE FUNCTION machine_message(preset text) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT json_build_object('name', name, 'code', name, 'title', title, 'cpu', cpu, 'memory', memory, 'centsPerMs', 0) FROM (VALUES
    ('micro', 'Micro', 0.25, 0.25), ('small-1x', 'Small 1x', 0.5, 0.5), ('small-2x', 'Small 2x', 1, 1), ('medium-1x', 'Medium 1x', 1, 2),
    ('medium-2x', 'Medium 2x', 2, 4), ('large-1x', 'Large 1x', 4, 8), ('large-2x', 'Large 2x', 8, 16)
  ) presets (name, title, cpu, memory) WHERE name = preset
  );
END
$$;

-- What a run's worker needs to know that it can go on, and with what.
CREATE FUNCTION execution_message(r runs) RETURNS json LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT present_members(json_build_object('version', '1', 'snapshot', snapshot_message(r), 'run', run_message(r),
    'batch', CASE WHEN r.batch_id IS NOT NULL THEN json_build_object('id', substr(r.batch_id, 7), 'friendlyId', r.batch_id) END,
    'completedWaitpoints', COALESCE((
      SELECT json_agg(present_members(message) ORDER BY number, place) FROM (
        SELECT w.number, 0 AS place, json_build_object('id', substr(p.id, 11), 'friendlyId', p.id, 'type', p.type, 'completedAt', iso(p.completed_at),
          'completedAfter', CASE WHEN p.type IN ('DATETIME', 'MANUAL') THEN iso(p.completes_at) END,
          'completedByTaskRun', CASE WHEN p.run_id IS NOT NULL THEN json_build_object('id', substr(p.run_id, 5), 'friendlyId', p.run_id) END,
          'completedByBatch', CASE WHEN p.batch_id IS NOT NULL THEN json_build_object('id', substr(p.batch_id, 7), 'friendlyId', p.batch_id) END,
          'output', p.output, 'outputType', COALESCE(p.output_type, 'application/json'), 'outputIsError', p.output_is_error) AS message
        FROM run_waits w JOIN waitpoints p ON p.id = w.waitpoint_id
        WHERE w.run_id = r.id AND w.resumed_in = r.snapshot_id
        UNION ALL
        -- A batch also gives the end of each of its runs, in the order of its items.
        SELECT w.number, i.index + 1, json_build_object('id', substr(c.id, 5), 'friendlyId', 'waitpoint_' || substr(c.id, 5), 'type', 'RUN', 'index', i.index,
          'completedAt', iso(c.finished_at), 'completedByTaskRun', json_build_object('id', substr(c.id, 5), 'friendlyId', c.id,
            'batch', json_build_object('id', substr(p.batch_id, 7), 'friendlyId', p.batch_id)),
          'output', o.output, 'outputType', o.type, 'outputIsError', c.status <> 'COMPLETED')
        FROM run_waits w JOIN waitpoints p ON p.id = w.waitpoint_id JOIN batch_items i ON i.batch_id = p.batch_id JOIN runs c ON c.id = i.run_id, run_outcome(c) o
        WHERE w.run_id = r.id AND w.resumed_in = r.snapshot_id
      ) completed
    ), '[]')))
  );
END
$$;

-- The worker of a version, or of the current one; null when there is none that can run.
CREATE FUNCTION worker_for(environment text, wanted_version text) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT CASE WHEN wanted_version IS NULL THEN (SELECT current_worker_id FROM environments WHERE id = environment)
    ELSE (SELECT id FROM workers WHERE environment_id = environment AND version = wanted_version AND ready) END
  );
END
$$;

-- How many runs of one key may hold a queue or limit at once, `own` being what was set for that key alone; null when nothing says so.
CREATE FUNCTION key_limit(q queues, own integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN q.paused THEN 0 WHEN COALESCE(q.limit_override, q.concurrency_limit) > 0 THEN COALESCE(own, q.limit_override, q.concurrency_limit)
    ELSE COALESCE(q.limit_override, q.concurrency_limit) END
$$;

-- The limits a run holds, from those of its task and what was asked for it: {"names"?: instead of the ones with a name of the
-- task, "gates"?: the same with their keys, "keys"?: {<name>: the key it has in that limit, which is added when missing}}.
CREATE FUNCTION choose_limits(of_task jsonb, asked jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  WITH held AS (
    -- The own limit of the task stays, whatever is asked for.
    SELECT 1 AS part, n, l ->> 'queue' AS queue, l ->> 'concurrencyKey' AS key FROM jsonb_array_elements(of_task) WITH ORDINALITY t (l, n)
    WHERE COALESCE(asked -> 'names', asked -> 'gates') IS NULL OR l ->> 'queue' LIKE 'limit/task/%'
    UNION ALL SELECT 2, n, 'limit/' || name, NULL FROM jsonb_array_elements_text(asked -> 'names') WITH ORDINALITY t (name, n)
    UNION ALL SELECT 2, n, l ->> 'queue', l ->> 'concurrencyKey' FROM jsonb_array_elements(asked -> 'gates') WITH ORDINALITY t (l, n) WHERE asked -> 'names' IS NULL
  ), keyed AS (
    SELECT part, n, queue, COALESCE(asked -> 'keys' ->> substr(queue, 7), key) AS key FROM held
    UNION ALL SELECT 3, n, 'limit/' || name, key FROM jsonb_each_text(asked -> 'keys') WITH ORDINALITY t (name, key, n) WHERE 'limit/' || name NOT IN (SELECT queue FROM held)
  )
  SELECT COALESCE(jsonb_agg(CASE WHEN key IS NULL THEN jsonb_build_object('queue', queue) ELSE jsonb_build_object('queue', queue, 'concurrencyKey', key) END ORDER BY part, n), '[]')
  FROM (SELECT DISTINCT ON (queue, key) * FROM keyed ORDER BY queue, key, part, n) once
  );
END
$$;

-- Takes up to `most` runs that are ready and within the limits of their queue, of the limits they hold and of the environment.
-- Two callers take turns, so each counts the runs the other took. With `regions`, only runs of those.
CREATE FUNCTION take_runs(environment text, most integer, regions text[] DEFAULT NULL) RETURNS json LANGUAGE plpgsql SET plan_cache_mode = force_generic_plan AS $$
DECLARE
  ids text[];
  taken json;
  -- Past how many runs that wait for a limit it looks in one queue.
  past integer := 0;
BEGIN
  PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE;
  IF EXISTS (SELECT FROM queues WHERE environment_id = environment AND name LIKE 'limit/%') THEN past := 100; END IF;
  WITH RECURSIVE going AS (
    SELECT id, queue, COALESCE(concurrency_key, '') AS key, limits FROM runs
    WHERE environment_id = environment AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING', 'EXECUTING_WITH_WAITPOINTS')
  ), held AS (
    -- How many hold each queue and limit: by key, and with a null key all together.
    SELECT name, key, count(DISTINCT id) AS n FROM (
      SELECT id, queue AS name, key FROM going
      UNION ALL SELECT id, l ->> 'queue', COALESCE(l ->> 'concurrencyKey', key) FROM going, jsonb_array_elements(limits) l
    ) places GROUP BY GROUPING SETS ((name, key), (name))
  ), lanes AS (
    -- Each queue and concurrency key with runs waiting, found by jumping from one to the next in the index.
    (SELECT queue, COALESCE(concurrency_key, '') AS key FROM runs WHERE environment_id = environment AND execution_status = 'QUEUED' ORDER BY 1, 2 LIMIT 1)
    UNION ALL
    SELECT n.* FROM lanes l CROSS JOIN LATERAL (
      SELECT queue, COALESCE(concurrency_key, '') FROM runs
      WHERE environment_id = environment AND execution_status = 'QUEUED' AND (queue, COALESCE(concurrency_key, '')) > (l.queue, l.key) ORDER BY 1, 2 LIMIT 1
    ) n
  ), seen AS (
    SELECT l.queue, l.key, past > 0 OR COALESCE(q.total_override, q.total_limit) IS NOT NULL AS limited, c.* FROM environments e CROSS JOIN lanes l
    LEFT JOIN queues q ON q.environment_id = e.id AND q.name = l.queue
    LEFT JOIN queue_key_limits k ON k.queue_id = q.id AND k.key = l.key AND k.expires_at > now()
    LEFT JOIN held h ON h.name = l.queue AND h.key = l.key
    CROSS JOIN LATERAL (SELECT GREATEST(0, LEAST(most, COALESCE(key_limit(q, k.concurrency_limit), e.max_concurrency) - COALESCE(h.n, 0))) AS n) room
    CROSS JOIN LATERAL (
      SELECT id, ready_at, limits FROM runs
      WHERE environment_id = environment AND execution_status = 'QUEUED' AND queue = l.queue AND COALESCE(concurrency_key, '') = l.key
        AND ready_at <= now() AND (due_at IS NULL OR due_at > now()) AND (regions IS NULL OR COALESCE(region, '') = ANY (regions))
      ORDER BY ready_at LIMIT CASE WHEN room.n > 0 AND l.key = '' THEN room.n + past ELSE room.n END
    ) c
    WHERE e.id = environment AND NOT e.paused
  ), places AS (
    -- Each place a run takes, and how many are free there. Where only the queue has a limit, `seen` kept to it.
    SELECT s.id, s.ready_at, p.name, b.key, LEAST(b.most, e.max_concurrency) - COALESCE(h.n, 0) AS room
    FROM seen s JOIN environments e ON e.id = environment
    CROSS JOIN LATERAL (SELECT s.queue AS name, s.key UNION ALL SELECT l ->> 'queue', COALESCE(l ->> 'concurrencyKey', s.key) FROM jsonb_array_elements(s.limits) l) p
    JOIN queues q ON q.environment_id = environment AND q.name = p.name
    LEFT JOIN queue_key_limits k ON k.queue_id = q.id AND k.key = p.key AND k.expires_at > now()
    CROSS JOIN LATERAL (VALUES (p.key, key_limit(q, k.concurrency_limit)), (NULL, COALESCE(q.total_override, q.total_limit))) b (key, most)
    LEFT JOIN held h ON h.name = p.name AND h.key IS NOT DISTINCT FROM b.key
    WHERE s.limited AND b.most IS NOT NULL
  ), able AS (
    -- With a concurrency key runs go in order, so one that waits holds those after it. Without one they do not wait for each other.
    SELECT * FROM (
      SELECT f.*, bool_and(fits) OVER (PARTITION BY queue, key ORDER BY ready_at, id) AS in_turn
      FROM (SELECT s.*, NOT EXISTS (SELECT FROM places p WHERE p.id = s.id AND p.room <= 0) AS fits FROM seen s WHERE limited) f
    ) f WHERE fits AND (key = '' OR in_turn)
  ), crowded AS (
    -- The first ones get the free places. One that is left out here, though another gave its place up elsewhere, goes next time.
    SELECT id FROM (SELECT p.id, p.room, row_number() OVER (PARTITION BY p.name, p.key ORDER BY p.ready_at, p.id) AS place FROM places p JOIN able a ON a.id = p.id) p WHERE place > room
  ), placed AS (
    SELECT id FROM (
      SELECT a.*, bool_and(gets) OVER (PARTITION BY queue, key ORDER BY ready_at, id) AS still_in_turn
      FROM (SELECT a.*, NOT EXISTS (SELECT FROM crowded c WHERE c.id = a.id) AS gets FROM able a) a
    ) a WHERE gets AND (key = '' OR still_in_turn)
  ), picked AS (
    SELECT id FROM seen WHERE NOT limited OR id IN (SELECT id FROM placed) ORDER BY ready_at
    LIMIT LEAST(most, GREATEST(0, (SELECT CAST(floor(max_concurrency * burst_factor) AS integer) FROM environments WHERE id = environment) - (SELECT count(*) FROM going)))
  ), matched AS (
    SELECT p.id, w.version, t.* FROM picked p JOIN runs r ON r.id = p.id
    LEFT JOIN workers w ON w.id = worker_for(environment, r.locked_version)
    LEFT JOIN worker_tasks t ON t.worker_id = w.id AND t.task = r.task
  ), moved AS (
    UPDATE runs r SET snapshot_id = DEFAULT, execution_status = CASE WHEN m.worker_id IS NULL THEN 'RUN_CREATED' ELSE 'PENDING_EXECUTING' END,
      note = CASE WHEN m.worker_id IS NULL THEN 'No worker has the task of the run yet' ELSE 'Run was dequeued for execution' END,
      worker_id = m.worker_id, locked_version = CASE WHEN m.worker_id IS NULL THEN r.locked_version ELSE m.version END, started_at = CASE WHEN m.worker_id IS NULL THEN r.started_at ELSE COALESCE(r.started_at, now()) END,
      max_attempts = COALESCE(r.max_attempts, CAST(m.retry ->> 'maxAttempts' AS integer)),
      max_duration_seconds = LEAST(r.max_duration_seconds, m.max_duration_seconds), machine = COALESCE(r.machine, m.machine, 'small-1x')
    FROM matched m WHERE r.id = m.id
    RETURNING r.id
  )
  SELECT array_agg(id) INTO ids FROM moved;

  SELECT COALESCE(json_agg(present_members(json_build_object('version', '1', 'dequeuedAt', iso(now()), 'workerQueueLength', 0,
    'snapshot', snapshot_message(r), 'image', d.image_reference, 'checkpoint', r.checkpoint, 'completedWaitpoints', execution_message(r) -> 'completedWaitpoints',
    'backgroundWorker', json_build_object('id', substr(w.id, 8), 'friendlyId', w.id, 'version', w.version, 'runtime', w.runtime), 'deployment', present_members(json_build_object('id', substr(d.id, 12), 'friendlyId', d.id, 'imagePlatform', d.image_platform)),
    'run', json_build_object('id', substr(r.id, 5), 'friendlyId', r.id, 'isTest', r.is_test, 'isReplay', r.replayed_from IS NOT NULL,
      'machine', machine_message(r.machine), 'attemptNumber', r.attempt + 1, 'masterQueue', COALESCE(r.region, e.id), 'traceContext', trace_message(r),
      'annotations', present_members(json_build_object('triggerSource', r.trigger_source, 'triggerAction', CASE WHEN r.replayed_from IS NULL THEN 'trigger' ELSE 'replay' END,
        'rootTriggerSource', r.root_trigger_source, 'taskKind', r.task_kind, 'buffer', r.buffer))),
    'environment', json_build_object('id', e.id, 'type', e.type), 'organization', json_build_object('id', e.organization_id), 'project', json_build_object('id', e.project_id),
    'placementTags', json_build_array()))), '[]') INTO taken
  FROM runs r JOIN workers w ON w.id = r.worker_id LEFT JOIN deployments d ON d.worker_id = w.id JOIN environments e ON e.id = environment WHERE r.id = ANY (ids);
  RETURN taken;
END
$$;

CREATE FUNCTION never_started() RETURNS json LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT json_build_object('type', 'INTERNAL_ERROR', 'code', 'TASK_RUN_DEQUEUED_MAX_RETRIES',
    'message', 'Trying to create an attempt failed multiple times, exceeding how many times we retry.')
$$;

-- What happens on time with nobody calling: delays, TTLs and waits end, silent workers are given up, and the children of
-- canceled runs are canceled. Run again, or by two callers at once, it does each
-- thing once. (`followers` is in 0015, `streams` in 0016, sessions in 0023, webhooks in 0032.)
CREATE FUNCTION advance_time(most integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  advanced integer;
  canceled text[];
BEGIN
  WITH due AS (
    SELECT r.id, r.execution_status AS state, r.ttl, r.attempt, e.type = 'DEVELOPMENT' AS development, r.lost_starts >= 10 AS given_up,
      CASE WHEN is_parked(r) THEN r.external_deployment_id END AS parked_for,
      r.attempt < COALESCE(r.max_attempts, 1) AS may_retry
    FROM runs r JOIN environments e ON e.id = r.environment_id
    WHERE r.due_at <= now() ORDER BY r.due_at LIMIT most FOR NO KEY UPDATE OF r SKIP LOCKED
  ), decided AS (
    SELECT id, state, CASE
        WHEN state = 'DELAYED' OR state = 'PENDING_EXECUTING' AND NOT given_up THEN 'QUEUED'
        WHEN state IN ('EXECUTING', 'EXECUTING_WITH_WAITPOINTS') AND may_retry AND NOT development THEN 'QUEUED'
        ELSE 'FINISHED'
      END AS next,
      CASE WHEN state IN ('QUEUED', 'RUN_CREATED') THEN 'EXPIRED' WHEN state = 'PENDING_EXECUTING' THEN 'SYSTEM_FAILURE'
        WHEN state = 'PENDING_CANCEL' OR development THEN 'CANCELED' ELSE 'FAILED' END AS ending,
      CASE WHEN parked_for IS NULL THEN 'Run was expired' ELSE 'Run was expired because no deployment with external id ''' || parked_for || ''' became available' END AS expired,
      CASE
        WHEN parked_for IS NOT NULL THEN json_build_object('type', 'STRING_ERROR', 'raw', 'Run expired because no deployment with external id ''' || parked_for || ''' became available')
        WHEN state IN ('QUEUED', 'RUN_CREATED') THEN json_build_object('type', 'STRING_ERROR', 'raw', 'Run expired because the TTL (' || ttl || ') was reached')
        WHEN state = 'PENDING_EXECUTING' THEN never_started()
        ELSE json_build_object('type', 'INTERNAL_ERROR', 'code', CASE state WHEN 'EXECUTING' THEN 'TASK_RUN_STALLED_EXECUTING' ELSE 'TASK_RUN_STALLED_EXECUTING_WITH_WAITPOINTS' END,
          'message', 'Run timed out after 5 minutes due to missing heartbeats (sent every 30s). ' || CASE WHEN development
            THEN 'Check if your `trigger.dev dev` CLI is still running, or if CPU-heavy work is blocking the main thread.'
            ELSE 'This typically happens when CPU-heavy work blocks the main thread.' END)
      END AS error
    FROM due
  )
  UPDATE runs r SET snapshot_id = DEFAULT, execution_status = d.next, status = d.ending,
    note = CASE state WHEN 'DELAYED' THEN 'Delayed run was enqueued' WHEN 'PENDING_CANCEL' THEN 'The worker never said it stopped'
      WHEN 'QUEUED' THEN d.expired WHEN 'RUN_CREATED' THEN d.expired WHEN 'PENDING_EXECUTING' THEN 'The worker never started the run' ELSE 'The worker went silent' END,
    ready_at = CASE state WHEN 'DELAYED' THEN r.delayed_until - make_interval(secs => r.priority_ms / 1000.0) ELSE now() END,
    lost_starts = r.lost_starts + CASE state WHEN 'PENDING_EXECUTING' THEN 1 ELSE 0 END,
    error = CASE WHEN d.next = 'FINISHED' THEN COALESCE(r.error, d.error) END,
    failed_attempt = CASE WHEN d.next = 'QUEUED' AND state IN ('EXECUTING', 'EXECUTING_WITH_WAITPOINTS') THEN r.attempt ELSE r.failed_attempt END,
    lost_error = CASE WHEN d.next = 'QUEUED' AND state IN ('EXECUTING', 'EXECUTING_WITH_WAITPOINTS') THEN d.error END
  FROM decided d WHERE r.id = d.id;
  GET DIAGNOSTICS advanced = ROW_COUNT;

  UPDATE waitpoints SET completed_at = now(), output_is_error = type = 'MANUAL', output_type = 'application/json',
    output = CASE type WHEN 'MANUAL' THEN CAST(json_build_object('code', 'TRIGGER_WAITPOINT_TIMEOUT', 'message', 'Waitpoint timed out at ' || iso(completes_at)) AS text) END
  WHERE id IN (SELECT id FROM waitpoints WHERE completed_at IS NULL AND completes_at <= now() ORDER BY completes_at LIMIT most FOR NO KEY UPDATE SKIP LOCKED);

  -- A batch whose items stopped coming is given up, and whoever waits for it goes on with an error.
  WITH late AS (
    UPDATE batches SET status = 'ABORTED', updated_at = now()
    WHERE id IN (SELECT id FROM batches WHERE sealed_at IS NULL AND status = 'PENDING' AND created_at <= now() - interval '30 minutes' ORDER BY created_at LIMIT most FOR NO KEY UPDATE SKIP LOCKED)
    RETURNING id, run_count
  )
  UPDATE waitpoints w SET completed_at = now(), output_is_error = true, output_type = 'application/json',
    output = CAST(json_build_object('type', 'STRING_ERROR', 'raw', 'Batch ' || l.id || ' was never fully created: its ' || l.run_count
      || ' items could not be streamed before it timed out, so the batch can never complete. batchTriggerAndWait failed rather than waiting forever.') AS text)
  FROM late l WHERE w.batch_id = l.id AND w.completed_at IS NULL;

  WITH taken AS (
    DELETE FROM run_cancellations WHERE run_id IN (SELECT run_id FROM run_cancellations LIMIT most FOR UPDATE SKIP LOCKED) RETURNING run_id
  )
  SELECT array_agg(run_id) INTO canceled FROM taken;
  PERFORM cancel_runs(canceled, 'Parent run was cancelled', false) WHERE canceled IS NOT NULL;

  DELETE FROM followers WHERE until < now();
  DELETE FROM streams WHERE id IN (SELECT id FROM streams WHERE written_at < now() - interval '28 days' AND run_id IS NOT NULL LIMIT most);
  PERFORM forget_old_sessions(most);
  PERFORM forget_old_webhooks(most);
  RETURN advanced;
END
$$;

-- Versions are the day and a count within it: 20261224.1, 20261224.2.
CREATE FUNCTION next_version(last text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT today || '.' || CASE WHEN split_part(last, '.', 1) = today THEN CAST(split_part(last, '.', 2) AS integer) + 1 ELSE 1 END
  FROM (SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') AS today) t
$$;

CREATE FUNCTION store_worker(environment text, named text, about jsonb, tasks jsonb, can_run boolean) RETURNS workers LANGUAGE plpgsql AS $$
DECLARE
  made workers;
BEGIN
  INSERT INTO workers (environment_id, version, content_hash, sdk_version, cli_version, runtime, runtime_version, ready, webhooks, created_at)
  VALUES (environment, named, about ->> 'contentHash', about ->> 'packageVersion', about ->> 'cliPackageVersion', about ->> 'runtime', about ->> 'runtimeVersion', can_run, CAST(about ->> 'webhooks' AS json), clock_timestamp())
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

-- What a person set on a queue or limit stays. The own limit a task no longer has next to its queue goes, with what was set on it.
CREATE FUNCTION store_queues(environment text, queue_list jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO queues AS q (environment_id, name, type, concurrency_limit, total_limit, of_task)
  SELECT e.id, l.name, l.type, CASE WHEN l."concurrencyLimit" IS NOT NULL THEN GREATEST(0, LEAST(l."concurrencyLimit", e.max_concurrency)) END, l."totalLimit", COALESCE(l."ofTask", false)
  FROM jsonb_to_recordset(queue_list) AS l (name text, type text, "concurrencyLimit" integer, "totalLimit" integer, "ofTask" boolean, "isGone" boolean), environments e
  WHERE e.id = environment AND "isGone" IS NOT TRUE ORDER BY l.name
  ON CONFLICT (environment_id, name) DO UPDATE SET type = excluded.type, concurrency_limit = excluded.concurrency_limit, total_limit = excluded.total_limit, of_task = excluded.of_task;
  DELETE FROM queues q USING jsonb_to_recordset(queue_list) AS l (name text, "isGone" boolean) WHERE q.environment_id = environment AND q.name = l.name AND "isGone";
$$;

-- Lets go the runs that waited for a version with their task, and puts those sent before it was known in the queue its code names.
CREATE FUNCTION release_runs(environment text) RETURNS void LANGUAGE sql AS $$
  UPDATE runs r SET queue = t.queue FROM worker_tasks t
  WHERE r.environment_id = environment AND r.execution_status IN ('RUN_CREATED', 'DELAYED', 'QUEUED') AND NOT is_parked(r) AND r.queue = 'task/' || r.task
    AND t.worker_id = worker_for(environment, r.locked_version) AND t.task = r.task AND r.queue <> t.queue;
  UPDATE runs r SET snapshot_id = DEFAULT, execution_status = 'QUEUED', note = 'Its task has a worker now' FROM worker_tasks t
  WHERE r.environment_id = environment AND r.execution_status = 'RUN_CREATED' AND NOT is_parked(r) AND t.worker_id = worker_for(environment, r.locked_version) AND t.task = r.task
$$;

-- The newest version deployed by a name its deployer gave it; null when none is.
CREATE FUNCTION deployed_as(environment text, named text) RETURNS text LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
  RETURN (SELECT version FROM deployments WHERE environment_id = environment AND external_id = named AND status = 'DEPLOYED' ORDER BY version_order(version) DESC LIMIT 1);
END
$$;

-- Holds the runs that waited for a deployment of this name to it, and lets them go. One with a delay still waits for its end.
CREATE FUNCTION release_parked(environment text, named text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  there text := deployed_as(environment, named);
BEGIN
  IF there IS NULL THEN RETURN; END IF;
  UPDATE runs r SET snapshot_id = DEFAULT, locked_version = there, execution_status = CASE WHEN delayed_until > now() THEN 'DELAYED' ELSE 'QUEUED' END,
    note = CASE WHEN delayed_until > now() THEN 'Run is delayed' ELSE 'Its deployment is there now' END
  WHERE environment_id = environment AND external_deployment_id = named AND is_parked(r);
END
$$;

-- A deployment may land while a run that waits for it is being made, where neither sees the other. One of them waits for the
-- environment here, and what it reads after that has the other's work.
CREATE FUNCTION after_run_parked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM FROM environments WHERE id = NEW.environment_id FOR SHARE;
  PERFORM release_parked(NEW.environment_id, NEW.external_deployment_id);
  RETURN NULL;
END
$$;
CREATE TRIGGER after_run_parked AFTER INSERT ON runs FOR EACH ROW WHEN (is_parked(NEW)) EXECUTE FUNCTION after_run_parked();

-- Stores what `trigger dev` works on, which is current at once. The same code as the newest version gives that version back.
CREATE FUNCTION register_worker(environment text, about jsonb, tasks jsonb, queue_list jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  newest workers;
BEGIN
  PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE;
  SELECT * INTO newest FROM workers WHERE environment_id = environment ORDER BY created_at DESC LIMIT 1;
  IF newest.content_hash IS DISTINCT FROM about ->> 'contentHash' THEN
    newest := store_worker(environment, next_version(newest.version), about, tasks, true);
    UPDATE environments SET current_worker_id = newest.id WHERE id = environment;
  END IF;
  PERFORM store_queues(environment, queue_list);
  PERFORM release_runs(environment);
  RETURN json_build_object('id', newest.id, 'version', newest.version, 'contentHash', newest.content_hash, 'warnings', json_build_array());
END
$$;

-- Why a run asked for cannot start; null when it can.
CREATE FUNCTION start_problem(environment text, named text, region text, wanted_version text, limits jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT COALESCE(region_problem(environment, region), CASE WHEN limits IS NOT NULL THEN (
    SELECT 'A run can hold at most four concurrency limits, counting the task''s inline limit and any added by a concurrencyKey entry; this request resolves to ' || n || '.'
    FROM (SELECT jsonb_array_length(choose_limits(COALESCE((SELECT t.limits FROM worker_tasks t WHERE t.worker_id = worker_for(environment, wanted_version) AND t.task = named), '[]'), limits)) AS n) c WHERE n > 4) END)
  );
END
$$;

-- Makes the runs of a list, or of the items of a batch. An item whose idempotency key already made a run gets that run:
-- the key's row is locked by the insert, so two calls with one key at the same time make one run.
CREATE FUNCTION start_runs(environment text, batch text, items jsonb) RETURNS TABLE (id text, "isCached" boolean, claims text) LANGUAGE plpgsql SET plan_cache_mode = force_generic_plan AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH source AS (
    SELECT i.* FROM (
      SELECT value AS item FROM jsonb_array_elements(items)
      UNION ALL
      SELECT item FROM batch_items WHERE batch_id = batch
    ) listed, jsonb_to_record(listed.item) AS i (
      index integer, id text, task text, payload text, "payloadType" text, metadata text, "metadataType" text,
      tags jsonb, queue text, "delayedUntil" timestamptz, ttl text, "ttlSeconds" integer, "maxAttempts" integer,
      "maxDurationSeconds" integer, "priorityMs" integer, "idempotencyKey" text, "idempotencyOptions" json, "idempotencyExpiresAt" timestamptz,
      "concurrencyKey" text, limits jsonb, machine text, "isTest" boolean, "parentRunId" text, "errorCode" text, "errorMessage" text, "lockedVersion" text, "externalDeploymentId" text,
      "scheduleId" text, "createdAt" timestamptz, "readyAt" timestamptz, traceparent text, "fromWorker" text, "asLink" text, waits boolean, region text,
      source text, "clientSource" text, buffer jsonb, "replayedFrom" text, "bulkAction" text
    )
  ), claimed AS (
    INSERT INTO idempotency_keys AS k (environment_id, task, key, run_id, expires_at)
    SELECT DISTINCT ON (task, "idempotencyKey") environment, task, "idempotencyKey", id, "idempotencyExpiresAt"
    FROM source WHERE "idempotencyKey" IS NOT NULL
    ORDER BY task, "idempotencyKey", index
    ON CONFLICT (environment_id, task, key) DO UPDATE SET
      run_id = CASE WHEN k.expires_at <= now() THEN excluded.run_id ELSE k.run_id END,
      expires_at = CASE WHEN k.expires_at <= now() THEN excluded.expires_at ELSE k.expires_at END
    RETURNING task, key, run_id
  ), chosen AS (
    SELECT s.*, COALESCE(c.run_id, s.id) AS run_id, CASE WHEN NOT p.as_link THEN split_part(p.sent_from, '-', 2) END AS trace_id, split_part(p.sent_from, '-', 3) AS parent_span_id,
      COALESCE(s."errorCode", CASE WHEN problem IS NOT NULL THEN 'BATCH_ITEM_COULD_NOT_TRIGGER' END) AS code, problem,
      COALESCE(s."parentRunId", b.parent_run_id) AS started_by, COALESCE(s.waits, b.resume_parent, false) AS is_waited
    FROM source s LEFT JOIN claimed c ON c.task = s.task AND c.key = s."idempotencyKey"
    LEFT JOIN batches b ON b.id = batch
    CROSS JOIN LATERAL (SELECT CASE WHEN s."errorCode" IS NULL THEN start_problem(environment, s.task, s.region, s."lockedVersion", NULLIF(s.limits, 'null')) END AS problem) w
    CROSS JOIN LATERAL (SELECT COALESCE(sent_from(s.traceparent, s."fromWorker"), b.traceparent), COALESCE(b.as_link, s."asLink" = '1', false)) p (sent_from, as_link)
  ), made AS (
    INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload, payload_type, metadata, metadata_type, tags,
      queue, concurrency_key, limits, priority_ms, ready_at, delayed_until, ttl, ttl_seconds, expires_at, locked_version, max_attempts,
      max_duration_seconds, machine, is_test, trigger_function, idempotency_key, idempotency_options, parent_id, root_id, depth, batch_id, error, schedule_id, region, created_at, trace_id, parent_span_id, external_deployment_id,
      trigger_source, root_trigger_source, task_kind, buffer, replayed_from, bulk_actions)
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
      old.id, array_remove(ARRAY[c."bulkAction"], NULL)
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
      CASE part WHEN 1 THEN c.task || ' (cached)' ELSE 'There''s an existing run for idempotencyKey: ' || c."idempotencyKey" END, nanoseconds(now()),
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
  SELECT run_id AS id, run_id <> id AS "isCached",
    CAST(json_build_object('sub', environment, 'pub', true,
      'scopes', json_build_array('read:runs:' || run_id, 'write:inputStreams:' || run_id)) AS text) AS claims
  FROM chosen ORDER BY index;
END
$$;
