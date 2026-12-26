-- One action over many runs: cancel them, or start them again. It walks through its runs newest first, a step of 100 at a time, and
-- each step is one commit with the job of the next, so a server that dies goes on where it was and does nothing twice.
CREATE TABLE bulk_actions (
  id text PRIMARY KEY DEFAULT new_id('bulk_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  -- Who asked for it in the dashboard.
  person_id text,
  name text,
  type text NOT NULL CHECK (type IN ('CANCEL', 'REPLAY')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'ABORTED')),
  -- Which runs, as `runs_of` reads it. Its dates are fixed, so runs made later are not found.
  filter jsonb NOT NULL,
  -- Where runs started again go, when not where they went.
  region text,
  total integer NOT NULL,
  succeeded integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  -- The last run it looked at.
  seen_at timestamptz,
  seen_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  moved_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX bulk_actions_newest ON bulk_actions (environment_id, created_at DESC, id DESC);
CREATE INDEX runs_bulk_actions ON runs USING gin (bulk_actions) WHERE bulk_actions <> '{}';

-- The runs it could do nothing with, and why; the first 1,000 of those that had ended already, and as many of the others.
CREATE TABLE bulk_action_failures (
  bulk_action_id text NOT NULL REFERENCES bulk_actions (id) ON DELETE CASCADE,
  run_id text NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (bulk_action_id, run_id)
);

-- The runs of an environment that a filter finds: named ones, or those that match all it says.
CREATE FUNCTION runs_of(environment text, f jsonb) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM runs r WHERE r.environment_id = environment
    AND (NOT f ? 'runIds' OR r.id IN (SELECT jsonb_array_elements_text(f -> 'runIds')))
    AND (NOT f ? 'from' OR r.created_at >= CAST(f ->> 'from' AS timestamptz))
    AND (NOT f ? 'to' OR r.created_at <= CAST(f ->> 'to' AS timestamptz))
    AND (NOT f ? 'statuses' OR f -> 'statuses' ? r.status)
    AND (NOT f ? 'tasks' OR f -> 'tasks' ? r.task)
    AND (NOT f ? 'tags' OR r.tags && ARRAY(SELECT jsonb_array_elements_text(f -> 'tags')))
    AND (NOT f ? 'queues' OR f -> 'queues' ? r.queue)
    AND (NOT f ? 'machines' OR f -> 'machines' ? r.machine)
    AND (NOT f ? 'regions' OR f -> 'regions' ? COALESCE(r.region, r.environment_id))
    AND (NOT f ? 'versions' OR f -> 'versions' ? r.locked_version)
    AND (NOT f ? 'bulkAction' OR r.bulk_actions @> ARRAY[f ->> 'bulkAction'])
    AND (NOT f ? 'batch' OR r.batch_id = f ->> 'batch')
    AND (NOT f ? 'schedule' OR r.schedule_id = f ->> 'schedule')
    AND (NOT f ? 'isTest' OR r.is_test = CAST(f ->> 'isTest' AS boolean))
$$;

-- What a run hands on to one that starts it again in an environment.
CREATE FUNCTION replay_of(r runs, environment text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('task', r.task, 'payload', r.payload, 'payloadType', r.payload_type,
    -- As it was when it started, whatever its code made of it.
    'metadata', CASE WHEN r.first_metadata IS NULL THEN r.metadata ELSE r.first_metadata ->> 'data' END, 'metadataType', CASE WHEN r.first_metadata IS NULL THEN r.metadata_type ELSE r.first_metadata ->> 'type' END,
    'tags', r.tags, 'concurrencyKey', r.concurrency_key, 'machine', r.machine, 'isTest', r.is_test, 'replayedFrom', r.id,
    'queue', (SELECT q.name FROM queues q WHERE q.environment_id = environment AND q.name = r.queue),
    -- The limits it held, or when it held none, those of its task now.
    'limits', CASE WHEN r.limits <> '[]' THEN jsonb_build_object('gates', r.limits) END,
    -- Where it went, unless that region is gone.
    'region', CASE WHEN r.region IS NOT NULL AND region_problem(environment, r.region) IS NULL THEN r.region END)
$$;

-- New runs with the task, payload, tags and settings of old ones, for an action over many. What an old one asked of its
-- attempts, length, priority and time to live is not asked again: those are the ones of its task now.
CREATE FUNCTION replay_runs(environment text, ids text[], wanted_region text, bulk text) RETURNS SETOF text LANGUAGE sql AS $$
  SELECT made.id FROM (
    SELECT jsonb_agg(item) AS items FROM (
      SELECT replay_of(r, environment) || jsonb_build_object('index', row_number() OVER (), 'id', new_id('run_'), 'priorityMs', 0, 'source', 'dashboard', 'bulkAction', bulk,
        'ttl', CASE WHEN r.payload_type = 'application/x-trigger-buffer+json' THEN '0' END, 'region', COALESCE(NULLIF(wanted_region, ''), replay_of(r, environment) ->> 'region')) AS item
      FROM runs r WHERE r.id = ANY (ids) AND r.environment_id = environment
    ) listed
  ) l CROSS JOIN LATERAL start_runs(environment, NULL, l.items) made WHERE l.items IS NOT NULL
$$;

-- Makes one, whose first step the caller queues. `problem` is set and nothing is made when it may not begin.
CREATE FUNCTION start_bulk_action(environment text, wanted text, title text, wanted_region text, wanted_filter jsonb, person text) RETURNS TABLE (id text, problem text, message text) LANGUAGE plpgsql AS $$
BEGIN
  IF wanted = 'replay' THEN
    -- One at a time, or two callers would both find room.
    PERFORM 1 FROM environments e WHERE e.id = environment FOR NO KEY UPDATE;
    -- One that has not moved for half an hour is not going any more.
    IF (SELECT count(*) FROM bulk_actions b WHERE b.environment_id = environment AND b.type = 'REPLAY' AND b.status = 'PENDING' AND b.moved_at > now() - interval '30 minutes') >= 3 THEN
      RETURN QUERY SELECT CAST(NULL AS text), 'too_many', 'You can only run 3 bulk replays at a time in this environment. Wait for an in-progress replay to finish before starting another.';
      RETURN;
    END IF;
    IF region_unknown(wanted_region) IS NOT NULL THEN
      RETURN QUERY SELECT CAST(NULL AS text), 'region', region_unknown(wanted_region);
      RETURN;
    END IF;
  END IF;
  RETURN QUERY INSERT INTO bulk_actions AS b (environment_id, person_id, name, type, filter, region, total)
    VALUES (environment, person, title, upper(wanted), wanted_filter, CASE WHEN wanted = 'replay' THEN NULLIF(wanted_region, '') END, (SELECT count(*) FROM runs_of(environment, wanted_filter)))
    RETURNING b.id, CAST(NULL AS text), CAST(NULL AS text);
END
$$;

-- Does one step, and says if there is another.
CREATE FUNCTION move_bulk_action(moving text, most integer) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  b bulk_actions;
  found runs[];
  ids text[];
  over text[];
  done integer;
  more boolean;
BEGIN
  SELECT * INTO b FROM bulk_actions WHERE id = moving FOR UPDATE;
  IF b.status IS DISTINCT FROM 'PENDING' THEN RETURN false; END IF;
  found := ARRAY(SELECT r FROM runs_of(b.environment_id, b.filter) r WHERE b.seen_id IS NULL OR (r.created_at, r.id) < (b.seen_at, b.seen_id) ORDER BY r.created_at DESC, r.id DESC LIMIT most + 1);
  more := cardinality(found) > most;
  found := found[1:most];
  ids := ARRAY(SELECT r.id FROM unnest(found) r);
  IF b.type = 'CANCEL' THEN
    over := ARRAY(SELECT r.id FROM runs r WHERE r.id = ANY (ids) AND r.execution_status IN ('FINISHED', 'PENDING_CANCEL') ORDER BY r.id FOR NO KEY UPDATE);
    done := cancel_runs(ids, 'Bulk action ' || b.id || ' cancelled run', false);
    UPDATE runs SET bulk_actions = bulk_actions || b.id WHERE id = ANY (ids);
    INSERT INTO bulk_action_failures (bulk_action_id, run_id, reason)
    SELECT b.id, id, 'Already finished' FROM unnest(over) id LIMIT GREATEST(0, 1000 - b.failed);
  ELSE
    done := (SELECT count(*) FROM replay_runs(b.environment_id, ids, b.region, b.id));
  END IF;
  UPDATE bulk_actions SET succeeded = succeeded + done, failed = failed + cardinality(ids) - done, moved_at = now(),
    seen_at = COALESCE((found[cardinality(found)]).created_at, seen_at), seen_id = COALESCE((found[cardinality(found)]).id, seen_id),
    status = CASE WHEN more THEN 'PENDING' ELSE 'COMPLETED' END, completed_at = CASE WHEN NOT more THEN now() END
  WHERE id = b.id;
  RETURN more;
END
$$;

CREATE FUNCTION bulk_action_shown(b bulk_actions) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_strip_nulls(json_build_object('id', b.id, 'name', b.name, 'type', b.type, 'status', b.status,
    'counts', json_build_object('total', b.total, 'success', b.succeeded, 'failure', b.failed), 'createdAt', iso(b.created_at), 'completedAt', iso(b.completed_at)))
$$;
