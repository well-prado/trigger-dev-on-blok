-- Sessions: a conversation that outlives the runs that hold it. It has a channel to its task (`in`) and one from it (`out`),
-- and at most one live run, which is started again when a message comes and none is there.
CREATE TABLE sessions (
  -- They sort by the time they were made, so a page is found from the id at its edge.
  id text PRIMARY KEY CHECK (starts_with(id, 'session_')),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  external_id text CHECK (NOT starts_with(external_id, 'session_')),
  type text NOT NULL,
  task text NOT NULL,
  -- What every run of it starts with, as it was sent, and its options as start_runs takes them.
  trigger_config json NOT NULL,
  run_options jsonb NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  metadata json,
  current_run_id text REFERENCES runs (id) ON DELETE SET NULL,
  closed_at timestamptz,
  closed_reason text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, external_id)
);
CREATE INDEX sessions_page ON sessions (environment_id, id DESC);
CREATE INDEX sessions_run ON sessions (current_run_id) WHERE current_run_id IS NOT NULL;

CREATE TABLE session_runs (
  run_id text PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('initial', 'continuation', 'upgrade', 'manual', 'skew-threshold')),
  -- How far the reply was when the run before stopped in the middle of it: {"afterSteps", "messageId", "thresholdVersion"}.
  handover json,
  -- The next number of `in` when it started, and the first it was started to answer when that was there already.
  in_next bigint NOT NULL,
  in_first bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_runs_session ON session_runs (session_id, created_at DESC);

-- The records of sessions go away one by one when they are old: the session itself stays.
CREATE INDEX stream_records_sessions ON stream_records (written_at) WHERE starts_with(stream_id, 'session:');
CREATE FUNCTION forget_old_sessions(most integer) RETURNS void LANGUAGE sql AS $$
  DELETE FROM stream_records WHERE (stream_id, first) IN (SELECT stream_id, first FROM stream_records
    WHERE starts_with(stream_id, 'session:') AND written_at < now() - interval '28 days' ORDER BY written_at LIMIT most)
$$;

-- A session by its id or by the name its maker gave it.
CREATE FUNCTION find_session(environment text, named text) RETURNS sessions LANGUAGE sql STABLE AS $$
  SELECT s FROM sessions s WHERE s.environment_id = environment AND (s.id = named OR s.external_id = named)
$$;

-- The id of a stream of a session. One nobody made yet has its streams already, by the name it is asked for.
CREATE FUNCTION session_stream(environment text, session text, io text, channel text DEFAULT '') RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT 'session:' || environment || ':' || io || ':' || channel || ':' || session
$$;
CREATE FUNCTION session_key(s sessions) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(s.external_id, s.id)
$$;

-- A text as JSON, or null when it is none. A zero character, which Postgres cannot read out of one, becomes the sign for an
-- unknown one.
CREATE FUNCTION read_json(said text) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN is_json(kept) THEN CAST(kept AS json) END FROM replace(said, '\u0000', '\ufffd') kept
$$;

-- The oldest version the runs of a task's sessions may stay on; null for any.
CREATE FUNCTION session_floor(environment text, of_task text) RETURNS skew_thresholds LANGUAGE sql STABLE AS $$
  SELECT t FROM skew_thresholds t JOIN environments e ON e.id = t.environment_id AND e.type <> 'DEVELOPMENT'
  WHERE t.environment_id = environment AND t.task IN ('', of_task) ORDER BY version_order(t.version) DESC, t.task LIMIT 1
$$;

-- The members of an object but for some.
CREATE FUNCTION members_but(j json, dropped text[]) RETURNS json LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CAST('{' || COALESCE(string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ',' ORDER BY ordinality), '') || '}' AS json) FROM json_each(j) WITH ORDINALITY WHERE key <> ALL (dropped)
$$;

-- What a session names a version by (`lockToVersion`, `externalDeploymentId`) and no longer counts: once the environment asks
-- for a newer version than it is, and for the name of a deployment also while none has it.
CREATE FUNCTION dropped_pins(s sessions) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN floor.version IS NULL OR version_order(pin.locked) >= version_order(floor.version) THEN '{}' ELSE
    CASE WHEN pin.locked IS NOT NULL THEN ARRAY['lockToVersion'] ELSE '{}' END ||
    CASE WHEN COALESCE(version_order(deployed_as(s.environment_id, pin.named)) < version_order(floor.version), pin.named IS NOT NULL) THEN ARRAY['externalDeploymentId'] ELSE '{}' END END
  FROM session_floor(s.environment_id, s.task) floor
  CROSS JOIN (SELECT CASE WHEN s.trigger_config ->> 'lockToVersion' ~ '^\d+(\.\d+)*$' THEN s.trigger_config ->> 'lockToVersion' END AS locked, s.trigger_config ->> 'externalDeploymentId' AS named) pin
$$;
CREATE FUNCTION shown_config(s sessions) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN dropped = '{}' THEN s.trigger_config ELSE members_but(s.trigger_config, dropped) END FROM dropped_pins(s) dropped
$$;

CREATE FUNCTION session_message(s sessions, listed boolean DEFAULT false) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN listed THEN json_build_object('id', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'currentRunId', s.current_run_id, 'tags', s.tags, 'metadata', s.metadata,
      'closedAt', iso(s.closed_at), 'closedReason', s.closed_reason, 'expiresAt', iso(s.expires_at), 'createdAt', iso(s.created_at), 'updatedAt', iso(s.updated_at))
    ELSE json_build_object('id', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'triggerConfig', shown_config(s), 'currentRunId', s.current_run_id, 'tags', s.tags,
      'metadata', s.metadata, 'closedAt', iso(s.closed_at), 'closedReason', s.closed_reason, 'expiresAt', iso(s.expires_at), 'createdAt', iso(s.created_at), 'updatedAt', iso(s.updated_at)) END
$$;

-- What the task has said last on a session's `out`. `kind`: empty, record, or gone when its records were deleted.
CREATE FUNCTION session_out(environment text, session text, OUT kind text, OUT control text, OUT at timestamptz, OUT header json, OUT answered bigint, OUT consumed bigint) LANGUAGE sql STABLE AS $$
  WITH ended AS (SELECT * FROM streams WHERE id = session_stream(environment, session, 'out')),
  last AS (SELECT r.written_at, r.headers[cardinality(r.bodies)] AS header FROM ended e JOIN stream_records r ON r.stream_id = e.id WHERE r.first + cardinality(r.bodies) > e.trimmed ORDER BY r.first DESC LIMIT 1)
  SELECT CASE WHEN l.written_at IS NOT NULL THEN 'record' WHEN COALESCE(e.next, 0) = 0 THEN 'empty' ELSE 'gone' END, said ->> 'trigger-control', l.written_at, l.header,
    CASE WHEN said ->> 'session-in-event-id' ~ '^\d{1,15}$' THEN CAST(said ->> 'session-in-event-id' AS bigint) END,
    CASE WHEN said ->> 'session-in-consumed-id' ~ '^\d{1,15}$' THEN CAST(said ->> 'session-in-consumed-id' AS bigint) END
  FROM (SELECT) one LEFT JOIN ended e ON true LEFT JOIN last l ON true
  LEFT JOIN LATERAL (SELECT json_object_agg(h ->> 0, h ->> 1) AS said FROM json_array_elements(l.header) h) s ON true
$$;

-- The number the next record of a session's `in` gets.
CREATE FUNCTION session_in_next(environment text, session text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT next FROM streams WHERE id = session_stream(environment, session, 'in')), 0)
$$;

-- Starts the next run of a session, whose row its caller holds. One after another goes on with the conversation, so it is
-- not given the first message again.
CREATE FUNCTION start_session_run(s sessions, why text, handed json DEFAULT NULL, answers bigint DEFAULT NULL, on_version text DEFAULT NULL) RETURNS sessions LANGUAGE plpgsql AS $$
DECLARE
  options jsonb := s.run_options - array_replace(dropped_pins(s), 'lockToVersion', 'lockedVersion') || CASE WHEN on_version IS NOT NULL THEN jsonb_build_object('lockedVersion', on_version) ELSE '{}' END;
  sent json;
  made text := new_id('run_');
BEGIN
  SELECT CAST('{' || string_agg(CAST(to_json(key) AS text) || ':' || CAST(value AS text), ',' ORDER BY place) || '}' AS json) INTO sent FROM (
    SELECT key, value, ordinality AS place FROM json_each(s.trigger_config -> 'basePayload') WITH ORDINALITY
    WHERE key NOT IN ('sessionId', 'continuation', 'previousRunId') AND (s.current_run_id IS NULL OR key NOT IN ('message', 'messages', 'trigger'))
      AND NOT (key = 'idleTimeoutInSeconds' AND s.trigger_config -> key IS NOT NULL)
    UNION ALL SELECT 'idleTimeoutInSeconds', s.trigger_config -> 'idleTimeoutInSeconds', 10001 WHERE s.trigger_config -> 'idleTimeoutInSeconds' IS NOT NULL
    UNION ALL SELECT 'sessionId', to_json(s.id), 10002
    UNION ALL SELECT 'continuation', 'true', 10003 WHERE s.current_run_id IS NOT NULL
    UNION ALL SELECT 'previousRunId', to_json(s.current_run_id), 10004 WHERE s.current_run_id IS NOT NULL
  ) members;
  PERFORM start_runs(s.environment_id, NULL, jsonb_build_array(options || jsonb_build_object('index', 0, 'id', made, 'task', s.task, 'payload', CAST(sent AS text), 'payloadType', 'application/json', 'source', 'session')));
  INSERT INTO session_runs (run_id, session_id, reason, handover, in_next, in_first)
  VALUES (made, s.id, why, handed, CASE WHEN s.current_run_id IS NULL THEN 0 ELSE session_in_next(s.environment_id, session_key(s)) END, answers);
  UPDATE sessions SET current_run_id = made, updated_at = now() WHERE id = s.id RETURNING * INTO s;
  RETURN s;
END
$$;

-- Takes a session and its current run for the rest of the transaction, the run first, as its end does. Null when there is
-- none by that name.
CREATE FUNCTION hold_session(environment text, named text) RETURNS sessions LANGUAGE plpgsql AS $$
DECLARE
  seen sessions;
  held sessions;
BEGIN
  LOOP
    seen := find_session(environment, named);
    IF seen.id IS NULL THEN RETURN NULL; END IF;
    BEGIN
      PERFORM FROM runs WHERE id = seen.current_run_id FOR NO KEY UPDATE;
      SELECT * INTO held FROM sessions WHERE id = seen.id FOR NO KEY UPDATE;
      IF held.current_run_id IS NOT DISTINCT FROM seen.current_run_id THEN RETURN held; END IF;
      -- Another run took over meanwhile: lets go of the old one and looks again.
      RAISE EXCEPTION USING ERRCODE = 'TB001';
    EXCEPTION WHEN SQLSTATE 'TB001' THEN NULL;
    END;
  END LOOP;
END
$$;

-- The version a live run of a session leaves its own for, or null to let it be. It is left only when it does nothing: it
-- answered all it was sent, was never sent anything, or waits for more.
CREATE FUNCTION session_move(s sessions, r runs) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  floor skew_thresholds := session_floor(s.environment_id, s.task);
  key text := session_key(s);
  mine text;
  here text;
  o record;
BEGIN
  IF floor.version IS NULL THEN RETURN NULL; END IF;
  SELECT version INTO mine FROM workers WHERE id = r.worker_id;
  IF mine IS NULL OR version_order(mine) >= version_order(floor.version) THEN RETURN NULL; END IF;
  SELECT w.version INTO here FROM environments e JOIN workers w ON w.id = e.current_worker_id WHERE e.id = s.environment_id;
  IF here IS NULL OR version_order(here) < version_order(floor.version) THEN RETURN NULL; END IF;
  SELECT * INTO o FROM session_out(s.environment_id, key);
  IF (CASE o.kind WHEN 'record' THEN o.control = 'turn-complete' AND o.at < now() - interval '10 seconds' AND session_in_next(s.environment_id, key) <= COALESCE(o.consumed, -1) + 1
      WHEN 'empty' THEN json_typeof(COALESCE(s.trigger_config #> '{basePayload,message}', 'null')) = 'null' AND json_typeof(COALESCE(s.trigger_config #> '{basePayload,messages}', 'null')) = 'null'
        AND r.created_at < now() - interval '2 minutes' AND session_in_next(s.environment_id, key) = 0
      ELSE false END)
    OR EXISTS (SELECT FROM run_waits b JOIN waitpoints w ON w.id = b.waitpoint_id WHERE b.run_id = r.id AND b.resumed_in IS NULL AND w.completed_at IS NULL AND w.stream = session_stream(s.environment_id, key, 'in'))
  THEN RETURN here; END IF;
  RETURN NULL;
END
$$;

-- A held session gets a live run when it has none. `left_run` is the one that was moved away from, which may still be
-- stopping: what comes next is sent only once it did, or it could answer too.
CREATE FUNCTION ensure_session_run(INOUT s sessions, why text, OUT left_run text) LANGUAGE plpgsql AS $$
DECLARE
  r runs;
  there text;
  floor skew_thresholds;
BEGIN
  SELECT * INTO r FROM runs WHERE id = s.current_run_id;
  IF r.id IS NULL OR r.execution_status IN ('PENDING_CANCEL', 'FINISHED') THEN
    s := start_session_run(s, why);
    RETURN;
  END IF;
  there := session_move(s, r);
  IF there IS NOT NULL THEN
    floor := session_floor(s.environment_id, s.task);
    s := start_session_run(s, 'skew-threshold');
    PERFORM cancel_runs(ARRAY[r.id], 'Moved to ' || there || ' by the skew protection threshold' || CASE WHEN floor.task <> '' THEN ' for ' || floor.task ELSE '' END || '. Continued in ' || s.current_run_id || '.', false);
    left_run := r.id;
  END IF;
END
$$;

-- Waits a little for a run that was told to stop.
CREATE FUNCTION wait_until_stopped(run text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..100 LOOP
    IF NOT EXISTS (SELECT FROM runs WHERE id = run AND execution_status <> 'FINISHED') THEN RETURN true; END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RETURN false;
END
$$;

-- Why a session takes nothing more, or null.
CREATE FUNCTION session_ended(s sessions) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN s.closed_at IS NOT NULL THEN 'closed' WHEN s.expires_at < now() THEN 'expired' END
$$;

-- Makes a session with its first run. One with that name already takes the new configuration, and gets a run when it has none.
CREATE FUNCTION open_session(made sessions, token text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  s sessions;
  ended text;
  is_new boolean;
BEGIN
  INSERT INTO sessions (id, environment_id, external_id, type, task, trigger_config, run_options, tags, metadata, expires_at)
  VALUES (made.id, made.environment_id, made.external_id, made.type, made.task, made.trigger_config, made.run_options, COALESCE(made.tags, '{}'), made.metadata, made.expires_at)
  ON CONFLICT (environment_id, external_id) DO NOTHING RETURNING * INTO s;
  is_new := s.id IS NOT NULL;
  IF NOT is_new THEN s := hold_session(made.environment_id, made.external_id); END IF;
  ended := session_ended(s);
  IF ended IS NOT NULL THEN RETURN as_json(409, json_build_object('error', 'Session is ' || ended || '; use a different externalId to create a new session')); END IF;
  IF NOT is_new THEN UPDATE sessions SET trigger_config = made.trigger_config, run_options = made.run_options, updated_at = now() WHERE id = s.id RETURNING * INTO s; END IF;
  SELECT (e.s).* INTO s FROM ensure_session_run(s, CASE WHEN is_new THEN 'initial' ELSE 'continuation' END) e;
  RETURN as_json(CASE WHEN is_new THEN 201 ELSE 200 END, joined_members(session_message(s), json_build_object('runId', s.current_run_id, 'publicAccessToken', token, 'isCached', NOT is_new,
    'pendingVersion', EXISTS (SELECT FROM runs WHERE id = s.current_run_id AND status = 'PENDING_VERSION'))));
END
$$;

-- What a waitpoint that waits for a record is completed with.
CREATE FUNCTION wake_session_waits(stream text, number bigint, name text, sent text) RETURNS void LANGUAGE sql AS $$
  UPDATE waitpoints SET completed_at = now(), output = CASE WHEN as_record THEN '{"seqNum":' || number || ',"id":' || to_json(name) || E'}\n' || sent ELSE sent END,
    output_type = CASE WHEN as_record THEN 'application/vnd.trigger.session-record' ELSE 'application/json' END
  WHERE waitpoints.stream = wake_session_waits.stream AND completed_at IS NULL
$$;

-- Adds a record to a stream of a session, unless one its sender gave the same name is there. Gives its number.
CREATE FUNCTION write_session(s sessions, io text, channel text, sent text, part text DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  stream text := session_stream(s.environment_id, session_key(s), io, channel);
  name text := COALESCE(part, left(new_id(''), 7));
  number bigint;
BEGIN
  -- Those who send take turns, so the same one sent twice at once is found.
  INSERT INTO streams (id, next) VALUES (stream, 0) ON CONFLICT (id) DO UPDATE SET written_at = now();
  IF NOT EXISTS (SELECT FROM stream_records r WHERE r.stream_id = stream AND r.part = write_session.part) THEN
    number := write_stream(stream, ARRAY['{"data":' || to_json(sent) || ',"id":' || to_json(name) || '}'], NULL, NULL, NULL, part, session_stream(s.environment_id, s.id, io, channel));
  END IF;
  IF channel = '' THEN PERFORM wake_session_waits(stream, number, name, sent); END IF;
  RETURN number;
END
$$;

-- A message without what only this server may say of itself: that a webhook sent it, or through which channel it came.
CREATE FUNCTION plain_message(sent text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  said json := read_json(sent);
  inside json := CASE WHEN json_typeof(said) = 'object' THEN said -> 'payload' END;
BEGIN
  IF json_typeof(inside) = 'object' AND (inside ->> 'actionSource' = 'webhook' OR inside -> 'channelEvent' IS NOT NULL) THEN
    inside := members_but(inside, CASE WHEN inside ->> 'actionSource' = 'webhook' THEN ARRAY['channelEvent', 'actionSource'] ELSE ARRAY['channelEvent'] END);
    RETURN joined_members(members_but(said, ARRAY['payload']), json_build_object('payload', inside));
  END IF;
  RETURN sent;
END
$$;

-- Sends something to a session, or says what its task answers. The run that is to read it is there first. When that one had to
-- be moved, nothing is sent yet and `left_run` is the run to wait for.
CREATE FUNCTION append_to_session(environment text, named text, io text, channel text, sent text, part text, is_public boolean, OUT answered answer, OUT left_run text) LANGUAGE plpgsql AS $$
DECLARE
  s sessions := CASE WHEN channel = '' THEN hold_session(environment, named) ELSE find_session(environment, named) END;
  ended text := session_ended(s);
  ensured record;
  number bigint;
BEGIN
  IF s.id IS NULL THEN answered := as_json(404, '{"error":"Resource not found"}'); RETURN; END IF;
  IF ended = 'closed' THEN
    answered := as_json(409, json_build_object('ok', false, 'error', 'Cannot append to a closed session', 'code', 'session_closed', 'closedReason', s.closed_reason));
  ELSIF ended = 'expired' THEN
    answered := as_json(400, CASE WHEN channel = '' THEN '{"ok":false,"error":"Cannot append to an expired session","code":"session_expired"}' ELSE '{"ok":false,"error":"Cannot append to an expired session"}' END);
  ELSIF io = 'out' AND is_public THEN
    answered := as_json(403, '{"ok":false,"error":"Appending to the out channel requires secret key authentication"}');
  ELSIF io = 'in' AND channel = '' AND is_public AND read_json(sent) ->> 'kind' IN ('handover', 'handover-skip') THEN
    answered := as_json(403, '{"ok":false,"error":"Appending a handover to the in channel requires secret key authentication"}');
  END IF;
  IF answered IS NOT NULL THEN RETURN; END IF;
  IF channel = '' THEN
    SELECT * INTO ensured FROM ensure_session_run(s, 'continuation');
    s := ensured.s;
    left_run := ensured.left_run;
    IF left_run IS NOT NULL THEN RETURN; END IF;
    IF io = 'in' THEN sent := plain_message(sent); END IF;
  END IF;
  number := write_session(s, io, channel, sent, part);
  answered := as_json(200, present_members(json_build_object('ok', true, 'seq', number, 'pendingVersion',
    CASE WHEN channel = '' AND EXISTS (SELECT FROM runs WHERE id = s.current_run_id AND status = 'PENDING_VERSION') THEN true END)));
END
$$;

-- Changes the tags or the metadata of a session.
CREATE FUNCTION change_session(environment text, named text, change json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  s sessions;
BEGIN
  SELECT * INTO s FROM sessions WHERE id = (find_session(environment, named)).id FOR NO KEY UPDATE;
  IF s.id IS NULL THEN RETURN as_json(404, '{"error":"Session not found"}'); END IF;
  IF change -> 'externalId' IS NOT NULL AND btrim(change ->> 'externalId') IS DISTINCT FROM s.external_id THEN
    RETURN as_json(422, '{"error":"externalId cannot be changed after creation; close this session and create a new one with the desired externalId"}');
  ELSIF change #> '{metadata,mcpBinding}' IS NOT NULL THEN
    RETURN as_json(422, '{"error":"metadata.mcpBinding is reserved for MCP agent chats and can''t be set or changed"}');
  END IF;
  UPDATE sessions SET updated_at = now(), tags = CASE WHEN change -> 'tags' IS NULL THEN tags ELSE ARRAY(SELECT json_array_elements_text(change -> 'tags')) END,
    metadata = CASE WHEN change -> 'metadata' IS NULL THEN metadata WHEN json_typeof(change -> 'metadata') <> 'null' THEN change -> 'metadata' END
  WHERE id = s.id RETURNING * INTO s;
  RETURN as_json(200, session_message(s));
END
$$;

-- Closes a session, once, and tells its run unless it is the one that asks.
CREATE FUNCTION close_session(environment text, named text, why text, calling_run text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  s sessions := hold_session(environment, named);
BEGIN
  IF s.id IS NULL THEN RETURN as_json(404, '{"error":"Session not found"}'); END IF;
  IF s.closed_at IS NULL THEN
    UPDATE sessions SET closed_at = now(), closed_reason = why, updated_at = now() WHERE id = s.id RETURNING * INTO s;
    IF s.current_run_id <> COALESCE(calling_run, '') THEN
      PERFORM write_session(s, 'in', '', CAST(json_build_object('kind', 'message', 'payload', present_members(json_build_object('chatId', session_key(s), 'trigger', 'close', 'closedReason', NULLIF(why, '')))) AS text));
    END IF;
  END IF;
  RETURN as_json(200, session_message(s));
END
$$;

-- Starts the run that takes a session over from the one that has it. One that goes on with a reply (`handed`) needs an SDK
-- that can: where the version it would get has none, it stays on the version of the run before. A move for the skew threshold
-- counts as one only when the run before is below it.
CREATE FUNCTION move_session(s sessions, calling_run text, why text, handed json) RETURNS sessions LANGUAGE sql AS $$
  SELECT start_session_run(s, m.why, CASE m.why WHEN 'skew-threshold' THEN joined_members(handed, json_build_object('thresholdVersion', m.floor)) WHEN 'upgrade' THEN handed END, NULL,
    CASE WHEN m.why = 'skew-threshold' OR handed IS NOT NULL THEN COALESCE((
      SELECT w.version FROM environments e JOIN workers w ON w.environment_id = e.id JOIN worker_tasks t ON t.worker_id = w.id AND t.task = s.task AND t.agent -> 'turnHandover' = 'true'
      WHERE e.id = s.environment_id AND CASE WHEN m.pinned IS NOT NULL THEN w.version = m.pinned WHEN m.named IS NOT NULL AND e.type <> 'DEVELOPMENT' THEN w.version = deployed_as(e.id, m.named) ELSE w.id = e.current_worker_id AND e.type <> 'DEVELOPMENT' END
    ), m.here) END)
  FROM (SELECT COALESCE((SELECT version FROM workers WHERE id = r.worker_id), r.locked_version) AS here, (session_floor(s.environment_id, s.task)).version AS floor FROM runs r WHERE r.id = calling_run) c
  CROSS JOIN LATERAL (SELECT c.*, CASE WHEN why IN ('initial', 'continuation', 'upgrade') OR why = 'skew-threshold' AND version_order(here) < version_order(floor) THEN why ELSE 'manual' END AS why) x
  CROSS JOIN LATERAL (SELECT x.*, config ->> 'lockToVersion' AS pinned, config ->> 'externalDeploymentId' AS named FROM (SELECT CASE WHEN x.why <> 'skew-threshold' THEN shown_config(s) END AS config) counted) m
$$;

-- A session that moves for an upgrade is held to the deployment that names from then on, or to none.
CREATE FUNCTION hold_to_deployment(s sessions, named text) RETURNS sessions LANGUAGE sql AS $$
  UPDATE sessions SET run_options = jsonb_set(run_options, '{externalDeploymentId}', COALESCE(to_jsonb(NULLIF(btrim(named), '')), 'null')),
    trigger_config = joined_members(members_but(trigger_config, ARRAY['externalDeploymentId']), present_members(json_build_object('externalDeploymentId', NULLIF(btrim(named), ''))))
  WHERE id = s.id RETURNING *
$$;

-- The current run hands its session over to a new one. Another run that asks is told which one has it.
CREATE FUNCTION hand_session_over(environment text, named text, calling_run text, why text, handed json, next_deployment text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  s sessions := hold_session(environment, named);
  swapped boolean := s.current_run_id IS NOT DISTINCT FROM calling_run;
BEGIN
  IF s.id IS NULL THEN RETURN as_json(404, '{"error":"Resource not found"}'); END IF;
  IF session_ended(s) = 'closed' THEN RETURN as_json(400, '{"error":"Cannot end-and-continue a closed session"}'); END IF;
  IF session_ended(s) = 'expired' THEN RETURN as_json(400, '{"error":"Cannot end-and-continue an expired session"}'); END IF;
  IF NOT EXISTS (SELECT FROM runs WHERE id = calling_run AND environment_id = environment) THEN RETURN as_json(404, '{"error":"callingRunId not found in this environment"}'); END IF;
  IF swapped AND why = 'upgrade' THEN s := hold_to_deployment(s, next_deployment); END IF;
  IF swapped THEN s := move_session(s, calling_run, why, handed); END IF;
  RETURN as_json(200, json_build_object('runId', s.current_run_id, 'swapped', swapped, 'pendingVersion', EXISTS (SELECT FROM runs WHERE id = s.current_run_id AND status = 'PENDING_VERSION')));
END
$$;

-- A run ended by itself, in the transaction of its end. When something was sent that it never read, or it stopped in the
-- middle of a reply to hand it over, its session goes on in a new one.
CREATE FUNCTION continue_session(r runs) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  s sessions;
  about session_runs;
  o record;
  said json;
  next_deployment text;
  answered_own boolean;
  since bigint;
  unread bigint;
BEGIN
  IF r.status IN ('CANCELED', 'EXPIRED') THEN RETURN; END IF;
  SELECT * INTO s FROM sessions WHERE current_run_id = r.id FOR NO KEY UPDATE;
  IF s.id IS NULL OR session_ended(s) IS NOT NULL
    OR NOT EXISTS (SELECT FROM worker_tasks WHERE worker_id = r.worker_id AND task = r.task AND trigger_source = 'AGENT') THEN RETURN; END IF;
  SELECT * INTO about FROM session_runs WHERE run_id = r.id;
  SELECT * INTO o FROM session_out(s.environment_id, session_key(s));
  IF o.kind = 'record' AND o.control = 'turn-handover' AND o.at >= r.created_at THEN
    SELECT json_object_agg(e ->> 0, e ->> 1) INTO said FROM json_array_elements(o.header) e;
    -- The name of the deployment to go on in, or empty for none. One too long was never a name.
    next_deployment := btrim(said ->> 'turn-handover-upgrade');
    IF length(next_deployment) <= 128 THEN s := hold_to_deployment(s, next_deployment); END IF;
    PERFORM move_session(s, r.id, CASE WHEN length(next_deployment) <= 128 THEN 'upgrade' ELSE 'skew-threshold' END,
      json_build_object('afterSteps', CASE WHEN said ->> 'turn-handover-steps' ~ '^\d{1,9}$' THEN CAST(said ->> 'turn-handover-steps' AS integer) ELSE 0 END));
    RETURN;
  END IF;
  -- What it said was deleted: whether it answered cannot be known, and a second answer is worse than none.
  IF o.kind = 'gone' THEN RETURN; END IF;
  answered_own := COALESCE(o.control = 'turn-complete' AND o.answered >= COALESCE(about.in_first, about.in_next), false);
  -- It died in the middle of a turn: trying the same message again could go on without end.
  IF r.status <> 'COMPLETED' AND NOT answered_own THEN RETURN; END IF;
  since := CASE WHEN answered_own THEN o.answered + 1 ELSE about.in_next END;
  SELECT number INTO unread FROM (
    SELECT number, read_json(read_json(body) ->> 'data') AS sent FROM records_after(session_stream(s.environment_id, session_key(s), 'in'), since - 1)
  ) records WHERE sent ->> 'kind' = 'message' AND COALESCE(sent #>> '{payload,trigger}', '') NOT IN ('close', 'preload') LIMIT 1;
  IF unread IS NOT NULL THEN PERFORM start_session_run(s, 'continuation', NULL, CASE WHEN o.control = 'turn-complete' AND o.answered IS NOT NULL THEN o.answered + 1 ELSE unread END); END IF;
END
$$;

-- One look at a stream of a session for who follows it (see look_at_stream). `start_at` 'latest' starts at the last record;
-- `settled` '1' ends the answer at once when the task has nothing more to say. Null when there is no such session.
CREATE FUNCTION look_at_session(environment text, named text, io text, channel text, last_seen text, start_at text, wait text, settled text, is_public boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('$http', CASE WHEN refused IS NOT NULL
    THEN json_build_object('status', CASE WHEN secret THEN 403 ELSE 400 END, 'headers', json_build_object('content-type', 'text/plain;charset=UTF-8'), 'rawText', refused)
    ELSE json_build_object('status', 200, 'headers', present_members(json_build_object('content-type', 'text/event-stream; charset=utf-8', 'x-stream-version', 'v2', 'x-last-chunk-index', '0', 'x-session-settled', CASE WHEN over THEN 'true' END)),
      'body', json_build_object('done', over, 'idleSeconds', COALESCE(CAST(wait AS integer), 60), 'events', CASE
        WHEN got.event IS NOT NULL THEN json_build_array(json_build_object('id', CAST(got.last AS text), 'event', 'batch', 'data', got.event))
        -- Where it began is said even with nothing there, or the next look could begin later and miss some.
        WHEN last_seen IS NULL AND lower(start_at) = 'latest' THEN json_build_array(json_build_object('id', CAST(seen.last AS text), 'event', 'ping', 'data', json_build_object('timestamp', CAST(extract(epoch FROM now()) * 1000 AS bigint))))
        ELSE '[]' END)) END)
  FROM (SELECT COALESCE(session_key(find_session(environment, named)), named) AS key) k
  CROSS JOIN LATERAL (SELECT session_stream(environment, key, io, channel) AS stream) i
  LEFT JOIN streams t ON t.id = i.stream
  CROSS JOIN LATERAL (SELECT CASE WHEN last_seen ~ '^-?\d{1,15}(,|$)' THEN CAST(split_part(last_seen, ',', 1) AS bigint) WHEN lower(start_at) = 'latest' THEN COALESCE(t.next, 0) - 2 ELSE -1 END AS last) seen
  CROSS JOIN LATERAL (SELECT io = 'in' AND channel = '' AND is_public AS secret) p
  CROSS JOIN LATERAL (SELECT CASE WHEN secret THEN 'Reading the in channel requires secret key authentication' WHEN wait !~ '^-?\d{1,9}$' THEN 'Invalid timeout seconds'
    WHEN CAST(wait AS integer) < 1 THEN 'Timeout seconds must be greater than 0' WHEN CAST(wait AS integer) > 600 THEN 'Timeout seconds must be less than 600' END AS refused) checked
  CROSS JOIN LATERAL (SELECT settled = '1' AND io = 'out' AND COALESCE((SELECT control FROM session_out(environment, key)) = 'turn-complete', false) AS over) ended
  LEFT JOIN LATERAL read_stream(i.stream, seen.last) got ON true
  WHERE NOT starts_with(key, 'session_') OR EXISTS (SELECT FROM sessions WHERE id = key AND environment_id = environment)
$$;

-- The records of a stream after a number, all at once.
CREATE FUNCTION session_records(environment text, named text, io text, channel text, after text, is_public boolean) RETURNS answer LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN starts_with(key, 'session_') AND NOT EXISTS (SELECT FROM sessions WHERE id = key AND environment_id = environment) THEN as_json(404, '{"error":"Not found"}')
    WHEN io = 'in' AND channel = '' AND is_public THEN as_json(403, '{"ok":false,"error":"Reading the in channel requires secret key authentication"}')
    WHEN after !~ '^\d+$' THEN as_json(400, json_build_object('error', 'Query Error', 'details', json_build_array(json_build_object('origin', 'string', 'code', 'invalid_format', 'format', 'regex', 'pattern', '/^\d+$/',
      'path', json_build_array('afterEventId'), 'message', 'Invalid string: must match pattern /^\d+$/'))))
    ELSE as_json(200, json_build_object('records', COALESCE((
      SELECT json_agg(present_members(json_build_object('data', COALESCE(said -> 'data', to_json(CAST('' AS text))), 'id', COALESCE(said ->> 'id', ''), 'seqNum', number, 'timestamp', CAST(extract(epoch FROM written_at) * 1000 AS bigint), 'headers', header)) ORDER BY number)
      FROM records_after(session_stream(environment, key, io, channel), COALESCE(CAST(right(after, 18) AS bigint), -1))
      CROSS JOIN LATERAL (SELECT read_json(body) AS said) b), '[]'))) END
  FROM (SELECT COALESCE(session_key(find_session(environment, named)), named) AS key) k
$$;

-- A waitpoint of a run waits for the next record of a session after the last the run saw. One there already ends it at once.
-- Gives why it cannot, or null.
CREATE FUNCTION wait_for_session(environment text, run text, named text, io text, waitpoint text, last_seen bigint, wants_record boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  key text := COALESCE(session_key(find_session(environment, named)), named);
  followed text := session_stream(environment, key, io);
  found record;
BEGIN
  IF NOT EXISTS (SELECT FROM runs WHERE id = run AND environment_id = environment) THEN RETURN 'Run not found'; END IF;
  IF starts_with(key, 'session_') AND NOT EXISTS (SELECT FROM sessions WHERE id = key AND environment_id = environment) THEN RETURN 'Session not found'; END IF;
  -- Holds the stream, so what comes meanwhile finds the wait.
  INSERT INTO streams (id, next) VALUES (followed, 0) ON CONFLICT (id) DO UPDATE SET written_at = now();
  UPDATE waitpoints w SET stream = followed, as_record = wants_record WHERE w.id = waitpoint;
  SELECT number, read_json(body) AS said INTO found FROM records_after(followed, COALESCE(last_seen, -1)) LIMIT 1;
  IF found.number IS NOT NULL THEN PERFORM wake_session_waits(followed, found.number, COALESCE(found.said ->> 'id', ''), COALESCE(found.said ->> 'data', '')); END IF;
  RETURN NULL;
END
$$;

-- Records as the S2 protocol sends them, [{"body", "headers"}], for a stream whose name PUT gave; `format` 'base64' when
-- their texts are written so. One whose header has no name is a command to the stream: `trim` deletes the records before the
-- number in its body, of 8 bytes. Gives the place of the first, that of the next, and their times; null when there is no such
-- stream.
CREATE FUNCTION write_s2_records(environment text, named text, format text, records json) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  parts text[] := regexp_match(named, '^session:(in|out):([A-Za-z0-9._-]*):(.+)$', 's');
  stream text := session_stream(environment, parts[3], parts[1], parts[2]);
  about sessions := find_session(environment, parts[3]);
  many integer := json_array_length(records);
  bodies text[];
  headers json[];
  cut bigint;
  after bigint;
  at bigint;
BEGIN
  IF parts IS NULL THEN RETURN NULL; END IF;
  WITH sent AS (
    SELECT place, CASE WHEN format = 'base64' THEN decode(COALESCE(r ->> 'body', ''), 'base64') ELSE convert_to(COALESCE(r ->> 'body', ''), 'UTF8') END AS body,
      ARRAY(SELECT CASE WHEN format = 'base64' THEN json_build_array(convert_from(decode(h ->> 0, 'base64'), 'UTF8'), convert_from(decode(h ->> 1, 'base64'), 'UTF8')) ELSE h END
        FROM json_array_elements(CASE WHEN json_typeof(r -> 'headers') = 'array' THEN r -> 'headers' ELSE '[]' END) h) AS names
    FROM json_array_elements(records) WITH ORDINALITY l (r, place)
  )
  SELECT array_agg(convert_from(body, 'UTF8') ORDER BY place) FILTER (WHERE names[1] ->> 0 IS DISTINCT FROM ''),
    -- A token for who reads is not for the others who do.
    array_agg((SELECT json_agg(h) FROM unnest(names) h WHERE h ->> 0 <> 'public-access-token') ORDER BY place) FILTER (WHERE names[1] ->> 0 IS DISTINCT FROM ''),
    max(CASE WHEN names[1] ->> 0 = '' AND names[1] ->> 1 = 'trim' AND length(body) = 8 THEN CAST(CAST('x' || encode(body, 'hex') AS bit(64)) AS bigint) END)
  INTO bodies, headers, cut FROM sent;
  IF bodies IS NOT NULL THEN
    PERFORM write_stream(stream, bodies, NULL, NULL, headers, NULL, CASE WHEN about.id IS NOT NULL THEN session_stream(environment, about.id, parts[1], parts[2]) END);
  END IF;
  -- A command takes a number too.
  INSERT INTO streams AS s (id, next) VALUES (stream, many)
  ON CONFLICT (id) DO UPDATE SET next = s.next + many - COALESCE(cardinality(bodies), 0), trimmed = GREATEST(s.trimmed, CASE WHEN cut IS NOT NULL THEN LEAST(cut, s.next) END), written_at = now()
  RETURNING next INTO after;
  IF cut IS NOT NULL THEN DELETE FROM stream_records r WHERE r.stream_id = stream AND r.first + cardinality(r.bodies) <= (SELECT s.trimmed FROM streams s WHERE s.id = stream); END IF;
  at := CAST(extract(epoch FROM clock_timestamp()) * 1000 AS bigint);
  RETURN json_build_object('start', json_build_object('seq_num', after - many, 'timestamp', at), 'end', json_build_object('seq_num', after, 'timestamp', at), 'tail', json_build_object('seq_num', after, 'timestamp', at));
END
$$;

-- What a task needs to write to a stream of a session by itself, in the protocol of S2: this server speaks it too.
CREATE FUNCTION init_session_stream(environment text, named text, io text, channel text, origin text, token text, is_public boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('$http', CASE WHEN refused IS NOT NULL
    THEN json_build_object('status', CASE WHEN secret THEN 403 ELSE 400 END, 'headers', json_build_object('content-type', 'text/plain;charset=UTF-8'), 'rawText', refused)
    ELSE json_build_object('status', 202, 'body', json_build_object('version', 'v2'), 'headers', json_build_object('x-s2-access-token', regexp_replace(token, '^[Bb]earer +', ''), 'x-s2-basin', 'trigger-on-blok',
      'x-s2-endpoint', origin || '/realtime/v1/s2/v1', 'x-s2-flush-interval-ms', '100', 'x-s2-max-retries', '10', 'x-s2-stream-name', 'session:' || io || ':' || channel || ':' || key)) END)
  FROM (SELECT find_session(environment, named) AS s) f
  CROSS JOIN LATERAL (SELECT COALESCE(session_key(s), named) AS key, is_public AND (channel = '' OR io = 'out') AS secret) k
  CROSS JOIN LATERAL (SELECT CASE WHEN secret AND channel = '' THEN 'Initializing a session channel requires secret key authentication' WHEN secret THEN 'Initializing the out channel requires secret key authentication'
    WHEN session_ended(s) = 'closed' THEN 'Cannot initialize a channel on a closed session' WHEN session_ended(s) = 'expired' AND channel <> '' THEN 'Cannot initialize a channel on an expired session' END AS refused) c
  WHERE NOT starts_with(key, 'session_') OR (s).id IS NOT NULL
$$;
