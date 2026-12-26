-- Signals: a small message to every run of an environment that listens for its name. The latest of each name is kept, one more
-- for each task it was sent to. The stream `signals:<environment>` carries them all in every record, so a run that starts to
-- listen late has the state in the first record it gets.
CREATE TABLE signals (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  name text NOT NULL,
  -- The runs of one task only; empty for all.
  task text NOT NULL DEFAULT '',
  payload json NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The number of the record that sent it.
  seq bigint NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (environment_id, name, task)
);

CREATE FUNCTION signal_entry(s signals) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN s.task = '' THEN json_build_object('name', s.name, 'payload', s.payload, 'sentAt', iso(s.sent_at), 'seq', s.seq, 'id', s.id)
    ELSE json_build_object('name', s.name, 'task', s.task, 'payload', s.payload, 'sentAt', iso(s.sent_at), 'seq', s.seq, 'id', s.id) END
$$;

-- What is wrong with the name or the task of a signal, or null. Names that start with `trigger.` are this server's own.
CREATE FUNCTION signal_problem(name text, task text, may_be_ours boolean) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN name !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
      THEN format('"%s" isn''t a signal name: use 1 to 128 letters, digits, ".", "_", "-" or ":", starting with a letter or digit.', left(name, 140))
    WHEN NOT may_be_ours AND starts_with(name, 'trigger.') THEN 'Signal names starting with "trigger." are reserved.'
    WHEN length(task) NOT BETWEEN 1 AND 256 THEN 'A task id is 1 to 256 characters.' END
$$;

-- The number the next record of an environment's signals gets. Its row stays locked, so senders follow one another.
CREATE FUNCTION next_signal(environment text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO streams AS s (id, next) VALUES ('signals:' || environment, 0) ON CONFLICT (id) DO UPDATE SET next = s.next RETURNING next
$$;

-- Tells who listens how the signals of an environment stand, after a change to the one with this name. The last hundred
-- records stay, for a run that was away for a moment.
CREATE FUNCTION tell_signals(environment text, changed text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  number bigint;
  latest json := (SELECT COALESCE(json_agg(signal_entry(s) ORDER BY seq), '[]') FROM signals s WHERE environment_id = environment);
BEGIN
  number := write_stream('signals:' || environment, ARRAY[CAST(json_build_object('data', CAST(json_build_object('name', changed, 'latest', latest) AS text), 'id', gen_random_uuid()) AS text)]);
  IF number >= 100 THEN
    UPDATE streams SET trimmed = number - 99 WHERE id = 'signals:' || environment;
    DELETE FROM stream_records WHERE stream_id = 'signals:' || environment AND first < number - 99;
  END IF;
  RETURN number;
END
$$;

CREATE FUNCTION put_signal(environment text, named text, for_task text, sent json) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO signals (environment_id, name, task, payload, seq) VALUES (environment, named, for_task, sent, next_signal(environment))
  ON CONFLICT (environment_id, name, task) DO UPDATE SET payload = excluded.payload, seq = excluded.seq, sent_at = excluded.sent_at, id = excluded.id;
  SELECT tell_signals(environment, named)
$$;

-- Sends a signal: {"name", "payload", "task"}.
CREATE FUNCTION send_signal(environment text, asked json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  named text := read_json(CAST(asked AS text)) ->> 'name';
  for_task text := read_json(CAST(asked AS text)) ->> 'task';
  -- Postgres keeps a zero character in JSON and does not read it out of one: another stands in for it on the way.
  sent json := COALESCE(CAST(replace(CAST(CAST(replace(CAST(asked AS text), '\u0000', '\uFFFE') AS json) -> 'payload' AS text), '\uFFFE', '\u0000') AS json), 'null');
  problem text := signal_problem(named, for_task, false);
BEGIN
  IF problem IS NULL AND octet_length(CAST(sent AS text)) > 1024 THEN
    problem := format('A signal payload is at most 1024 bytes as JSON (got %s).', octet_length(CAST(sent AS text)));
  END IF;
  IF problem IS NOT NULL THEN RETURN as_json(400, json_build_object('error', problem)); END IF;
  PERFORM next_signal(environment);
  IF NOT EXISTS (SELECT FROM signals WHERE environment_id = environment AND name = named AND task = COALESCE(for_task, ''))
    AND (SELECT count(*) FROM signals WHERE environment_id = environment AND NOT starts_with(name, 'trigger.')) >= 32 THEN
    RETURN as_json(409, json_build_object('error', 'An environment holds the latest signal of at most 32 names (each name and task pair counts once). Clear one with unstable_signals.clear(name) first.'));
  END IF;
  RETURN as_json(200, json_build_object('seq', put_signal(environment, named, COALESCE(for_task, ''), sent)));
END
$$;

-- Forgets the latest signal of a name. Who listens is not told of it as a signal.
CREATE FUNCTION clear_signal(environment text, asked json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  named text := read_json(CAST(asked AS text)) ->> 'name';
  for_task text := read_json(CAST(asked AS text)) ->> 'task';
  problem text := signal_problem(named, for_task, false);
BEGIN
  IF problem IS NOT NULL THEN RETURN as_json(400, json_build_object('error', problem)); END IF;
  PERFORM next_signal(environment);
  DELETE FROM signals WHERE environment_id = environment AND name = named AND task = COALESCE(for_task, '');
  IF NOT FOUND THEN RETURN as_json(200, json_build_object('cleared', false)); END IF;
  RETURN as_json(200, json_build_object('cleared', true, 'seq', tell_signals(environment, named)));
END
$$;

-- The latest signal of a name sent to a task, or to all without one. `or_to_all` 'true' gives the newer of both.
CREATE FUNCTION latest_signal(environment text, named text, for_task text, or_to_all text) RETURNS answer LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN problem IS NOT NULL THEN as_json(400, json_build_object('error', problem))
    ELSE as_json(200, json_build_object('signal', (SELECT signal_entry(s) FROM signals s WHERE environment_id = environment AND name = named
      AND (task = COALESCE(for_task, '') OR or_to_all = 'true' AND task = '') ORDER BY seq DESC LIMIT 1))) END
  FROM (SELECT signal_problem(named, for_task, true) AS problem) p
$$;

-- One look at the signals of an environment for who listens (see look_at_stream). Whoever has seen none, or a number this
-- stream does not have, gets the last record: all are in it.
CREATE FUNCTION look_at_signals(environment text, last_seen text, wait text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('$http', CASE WHEN wait !~ '^\d{1,9}$' OR CAST(wait AS integer) NOT BETWEEN 1 AND 600
    THEN json_build_object('status', 400, 'headers', json_build_object('content-type', 'text/plain;charset=UTF-8'), 'rawText', 'Timeout seconds must be an integer from 1 to 600')
    ELSE json_build_object('status', 200, 'headers', json_build_object('content-type', 'text/event-stream; charset=utf-8', 'x-stream-version', 'v2'), 'body', json_build_object(
      'events', CASE WHEN got.event IS NULL THEN '[]' ELSE json_build_array(json_build_object('id', CAST(got.last AS text), 'event', 'batch', 'data', got.event)) END,
      'done', false, 'idleSeconds', COALESCE(CAST(wait AS integer), 60))) END)
  FROM (SELECT CAST((regexp_match(last_seen, '^(\d{1,15})(,|$)'))[1] AS bigint) AS last) seen
  LEFT JOIN streams t ON t.id = 'signals:' || environment
  LEFT JOIN LATERAL read_stream(t.id, CASE WHEN seen.last < t.next THEN seen.last ELSE t.next - 2 END) got ON true
$$;

-- Agents that move to a newer version in the middle of a reply learn the thresholds from a signal: the versions, and the tasks
-- whose current version can go on with a reply another began. It is sent when what it says changes.
CREATE FUNCTION signal_skew_thresholds(environment text) RETURNS void LANGUAGE sql AS $$
  SELECT put_signal(environment, 'trigger.skew-protection-threshold', '', said)
  FROM (SELECT max(version) FILTER (WHERE task = '') AS version, json_object_agg(task, version ORDER BY task COLLATE "C") FILTER (WHERE task <> '') AS tasks FROM skew_thresholds WHERE environment_id = environment) t
  CROSS JOIN LATERAL (
    SELECT json_agg(w.task ORDER BY w.task COLLATE "C") AS movable FROM environments e JOIN worker_tasks w ON w.worker_id = e.current_worker_id
    WHERE e.id = environment AND w.trigger_source = 'AGENT' AND w.agent -> 'turnHandover' = 'true'
      AND (t.version IS NOT NULL OR EXISTS (SELECT FROM skew_thresholds o WHERE o.environment_id = environment AND o.task = w.task))
  ) m
  CROSS JOIN LATERAL (SELECT present_members(json_build_object('environment', t.version, 'tasks', t.tasks, 'midTurnTasks', m.movable)) AS said) p
  WHERE CAST(said AS jsonb) <> COALESCE((SELECT CAST(payload AS jsonb) FROM signals WHERE environment_id = environment AND name = 'trigger.skew-protection-threshold' AND task = ''), '{}')
$$;
