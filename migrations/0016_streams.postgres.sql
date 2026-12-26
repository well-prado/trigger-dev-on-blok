-- Streams: what a task writes little by little, and what others send to it. Each is a list of records numbered from 0, so a
-- reader goes on from the last number it saw. One of a run is `<run>/<name>`, with `$trigger.input:<name>` for what is sent
-- to the run; one of a session (0023) is `session:<environment>:<in or out>:<channel>:<the name of the session>`, and the one
-- of an environment's signals (0025) is `signals:<environment>`.
CREATE TABLE streams (
  id text PRIMARY KEY,
  run_id text GENERATED ALWAYS AS (CASE WHEN starts_with(id, 'run_') THEN split_part(id, '/', 1) END) STORED REFERENCES runs (id) ON DELETE CASCADE,
  environment_id text GENERATED ALWAYS AS (CASE WHEN NOT starts_with(id, 'run_') THEN split_part(id, ':', 2) END) STORED REFERENCES environments (id) ON DELETE CASCADE,
  -- The number of the next record. Its row is locked by who writes, so numbers go up as they become visible.
  next bigint NOT NULL,
  -- The records before this one are gone.
  trimmed bigint NOT NULL DEFAULT 0,
  written_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX streams_old ON streams (written_at);
CREATE INDEX streams_run ON streams (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX streams_environment ON streams (environment_id) WHERE environment_id IS NOT NULL;

-- The records, as many to a row as came together: a model writes hundreds of small ones.
CREATE TABLE stream_records (
  stream_id text NOT NULL REFERENCES streams (id) ON DELETE CASCADE,
  first bigint NOT NULL,
  bodies text[] NOT NULL,
  -- Of each record, as [["name", "value"], ...], when any has one: a record that says something about the stream itself.
  headers json[],
  written_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Who sent them in one long upload, and the place there of the last: an upload that broke goes on from it.
  writer text,
  writer_last bigint,
  -- The name its sender gave to a record sent alone: sent again, it is not written again.
  part text,
  PRIMARY KEY (stream_id, first)
);
CREATE INDEX stream_records_writer ON stream_records (stream_id, writer, writer_last) WHERE writer IS NOT NULL;
CREATE UNIQUE INDEX stream_records_part ON stream_records (stream_id, part) WHERE part IS NOT NULL;

-- Adds records to a stream and tells its readers, under its other name too when it has one. Gives the number of the first.
CREATE FUNCTION write_stream(stream text, bodies text[], writer text DEFAULT NULL, writer_last bigint DEFAULT NULL,
  headers json[] DEFAULT NULL, part text DEFAULT NULL, other_name text DEFAULT NULL) RETURNS bigint LANGUAGE sql AS $$
  WITH placed AS (
    INSERT INTO streams AS s (id, next) VALUES (stream, cardinality(bodies))
    ON CONFLICT (id) DO UPDATE SET next = s.next + cardinality(bodies), written_at = now()
    RETURNING next - cardinality(bodies) AS first
  ), written AS (
    INSERT INTO stream_records (stream_id, first, bodies, writer, writer_last, headers, part) SELECT stream, first, bodies, writer, writer_last, headers, part FROM placed
  ), told AS (
    -- Counted, so that every one is told: LIMIT would stop at the first.
    SELECT count(pg_notify('blok_kv', 'p * ' || json_build_object('c', channel, 'm', NULL))) FROM followers WHERE channel IN ('stream:' || stream, 'stream:' || other_name) AND until > now()
  )
  SELECT first FROM placed, told
$$;

-- The place in an upload of the last record a writer got through, -1 when none.
CREATE FUNCTION written_by(stream text, by text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE(max(writer_last), -1) FROM stream_records WHERE stream_id = stream AND writer = by
$$;

-- What a request about the streams of a run is answered. The original's words, plain where its own are.
CREATE TYPE answer AS (status integer, type text, body text);
CREATE FUNCTION plain(status integer, text text) RETURNS answer LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT status, 'text/plain;charset=UTF-8', text $$;
CREATE FUNCTION as_json(status integer, body json) RETURNS answer LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT status, 'application/json; charset=utf-8', CAST(body AS text) $$;

-- The run a task writes to when it says itself, its parent or the first of its line. Nothing when the environment has none.
CREATE FUNCTION target_run(environment text, run text, target text) RETURNS runs LANGUAGE sql STABLE AS $$
  SELECT t FROM runs r JOIN runs t ON t.id = CASE target WHEN 'self' THEN r.id WHEN 'parent' THEN r.parent_id WHEN 'root' THEN r.root_id END AND t.environment_id = environment
  WHERE r.id = run AND r.environment_id = environment
$$;

-- Why a task cannot write to a stream, or null when it can; then the run says it has the stream.
CREATE FUNCTION open_stream(environment text, run text, target text, stream text, too_late text, OUT refused answer, OUT opened text) LANGUAGE plpgsql AS $$
DECLARE
  t runs;
BEGIN
  t := target_run(environment, run, target);
  opened := t.id;
  IF target NOT IN ('self', 'parent', 'root') THEN
    refused := as_json(400, json_build_object('error', 'Params Error', 'details', json_build_array(json_build_object('code', 'invalid_value', 'values', json_build_array('self', 'parent', 'root'),
      'path', json_build_array('target'), 'message', 'Invalid option: expected one of "self"|"parent"|"root"'))));
  ELSIF starts_with(stream, '$trigger.input:') THEN
    refused := as_json(400, json_build_object('error', 'Params Error', 'details', json_build_array(json_build_object('code', 'custom', 'path', json_build_array('streamId'), 'message', 'Reserved stream name'))));
  ELSIF t.id IS NULL THEN
    refused := plain(404, CASE WHEN EXISTS (SELECT FROM runs WHERE id = run AND environment_id = environment) THEN 'Target not found' ELSE 'Run not found' END);
  ELSIF t.finished_at IS NOT NULL AND too_late IS NOT NULL THEN
    refused := plain(400, too_late);
  ELSIF NOT stream = ANY (t.streams) THEN
    UPDATE runs SET streams = streams || stream WHERE id = t.id AND NOT stream = ANY (streams);
  END IF;
END
$$;

CREATE FUNCTION create_stream(environment text, run text, target text, stream text) RETURNS answer LANGUAGE sql AS $$
  -- The answer names the simple way to write, one upload to this server; what is written is read in the newer form.
  SELECT CASE WHEN o.refused IS NULL THEN as_json(202, '{"version":"v1"}') ELSE o.refused END
  FROM open_stream(environment, run, target, stream, 'Cannot initialize a realtime stream on a completed run') o
$$;

CREATE FUNCTION append_to_stream(environment text, run text, target text, stream text, part text, part_id text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  o record;
BEGIN
  SELECT * INTO o FROM open_stream(environment, run, target, stream, 'Cannot append to a realtime stream on a completed run');
  IF o.refused IS NOT NULL THEN RETURN o.refused; END IF;
  PERFORM write_stream(o.opened || '/' || stream, ARRAY[CAST(json_build_object('data', part, 'id', COALESCE(part_id, left(new_id(''), 7))) AS text)]);
  RETURN as_json(200, '{"ok":true}');
END
$$;

-- Some lines of an upload, each with its place in it. A writer whose connection broke may send again what came through.
CREATE FUNCTION upload_to_stream(environment text, run text, target text, stream text, by text, start text, lines json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  o record;
  seen bigint;
  fresh text[];
  last bigint;
BEGIN
  IF NOT start ~ '^\d{1,15}$' THEN RETURN plain(400, 'Invalid X-Resume-From-Chunk header value: ' || start); END IF;
  SELECT * INTO o FROM open_stream(environment, run, target, stream, NULL);
  IF o.refused IS NOT NULL THEN RETURN o.refused; END IF;
  -- One upload at a time to a stream.
  INSERT INTO streams (id, next) VALUES (o.opened || '/' || stream, 0) ON CONFLICT (id) DO UPDATE SET written_at = now();
  seen := written_by(o.opened || '/' || stream, by);
  SELECT array_agg('{"data":' || CAST(line -> 'value' AS text) || ',"id":' || to_json(by || '-' || place) || '}' ORDER BY place), max(place) INTO fresh, last
  FROM (SELECT line, CAST(start AS bigint) + CAST(line ->> 'index' AS bigint) AS place FROM json_array_elements(lines) line) l WHERE place > seen;
  IF fresh IS NOT NULL THEN PERFORM write_stream(o.opened || '/' || stream, fresh, by, last); END IF;
  RETURN plain(200, '');
END
$$;

-- How far a writer's upload came, for a writer that asks before it goes on. The original answers no other question here.
CREATE FUNCTION ask_upload(environment text, run text, target text, stream text, by text, asks_only boolean, OUT answered answer, OUT last bigint) LANGUAGE plpgsql STABLE AS $$
DECLARE
  t text := (target_run(environment, run, target)).id;
BEGIN
  last := written_by(t || '/' || stream, by);
  answered := CASE WHEN t IS NULL THEN plain(404, CASE WHEN EXISTS (SELECT FROM runs WHERE id = run AND environment_id = environment) THEN 'Target not found' ELSE 'Run not found' END)
    WHEN asks_only THEN plain(200, '') ELSE plain(405, 'Only HEAD requests are allowed for this endpoint') END;
END
$$;

-- What somebody sends to a run. The task reads it, or waits for it: then it ends the newest wait.
CREATE FUNCTION send_to_run(environment text, run text, stream text, sent text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  ended_at timestamptz;
  part text;
BEGIN
  SELECT finished_at INTO ended_at FROM runs WHERE id = run AND environment_id = environment;
  IF NOT FOUND THEN RETURN as_json(404, '{"ok":false,"error":"Run not found"}'); END IF;
  IF ended_at IS NOT NULL THEN RETURN as_json(400, '{"ok":false,"error":"Cannot send to input stream on a completed run"}'); END IF;
  IF stream = '$sandbox' THEN RETURN as_json(422, '{"ok":false,"error":"This run is not a sandbox, so it cannot be sent sandbox commands","code":"not_a_sandbox"}'); END IF;
  IF is_json(sent) THEN
    IF json_typeof(CAST(sent AS json)) = 'object' THEN part := CAST(CAST(sent AS json) -> 'data' AS text); END IF;
  END IF;
  IF part IS NULL THEN RETURN as_json(400, '{"ok":false,"error":"Invalid request body"}'); END IF;
  -- Holds the stream until the end, so a wait that begins now finds this part.
  PERFORM write_stream(run || '/$trigger.input:' || stream, ARRAY[CAST(json_build_object('data', part, 'id', 'inp_' || left(new_id(''), 12)) AS text)]);
  UPDATE waitpoints SET completed_at = now(), output = part, output_type = 'application/json'
  WHERE id = (SELECT w.id FROM waitpoints w WHERE w.stream = run || '/' || send_to_run.stream AND w.completed_at IS NULL ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AND completed_at IS NULL;
  RETURN as_json(200, '{"ok":true}');
END
$$;

-- A waitpoint waits for the next part sent to a run, after the last its task saw. One sent already ends it at once.
CREATE FUNCTION wait_for_part(environment text, run text, waited text, waitpoint text, last_seen bigint) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  full_name text := run || '/$trigger.input:' || waited;
  part text;
BEGIN
  PERFORM FROM runs WHERE id = run AND environment_id = environment;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO streams (id, next) VALUES (full_name, 0) ON CONFLICT (id) DO UPDATE SET written_at = now();
  UPDATE waitpoints SET stream = run || '/' || waited WHERE id = waitpoint;
  SELECT CAST(bodies[GREATEST(COALESCE(last_seen, -1) - first, -1) + 2] AS json) ->> 'data' INTO part FROM stream_records
  WHERE stream_id = full_name AND first + cardinality(bodies) > COALESCE(last_seen, -1) + 1 ORDER BY first LIMIT 1;
  IF FOUND THEN UPDATE waitpoints SET completed_at = now(), output = part, output_type = 'application/json' WHERE id = waitpoint AND completed_at IS NULL; END IF;
  RETURN true;
END
$$;

-- The records after a number, in order. Those before the oldest one kept are left out.
CREATE FUNCTION records_after(stream text, last_seen bigint) RETURNS TABLE (number bigint, written_at timestamptz, header json, body text) LANGUAGE sql STABLE AS $$
  SELECT r.first + b.place - 1, r.written_at, r.headers[b.place], b.body
  FROM (SELECT GREATEST(last_seen + 1, trimmed) AS start FROM streams WHERE id = stream) s
  -- The row that holds the first of them, and the rows after it.
  JOIN stream_records r ON r.stream_id = stream AND r.first >= COALESCE((SELECT max(first) FROM stream_records WHERE stream_id = stream AND first <= s.start), 0)
  CROSS JOIN LATERAL unnest(r.bodies) WITH ORDINALITY b (body, place)
  WHERE r.first + b.place - 1 >= s.start ORDER BY 1
$$;

-- The records after a number, up to a thousand, as one event of the original's newer form; null when there is none.
CREATE FUNCTION read_stream(stream text, last_seen bigint, OUT last bigint, OUT event text) LANGUAGE sql STABLE AS $$
  SELECT max(number), CAST(json_build_object('records', json_agg(CASE WHEN header IS NULL
      THEN json_build_object('seq_num', number, 'timestamp', at, 'body', body)
      ELSE present_members(json_build_object('seq_num', number, 'timestamp', at, 'headers', header, 'body', NULLIF(body, ''))) END ORDER BY number)) AS text)
  FROM (SELECT number, CAST(extract(epoch FROM written_at) * 1000 AS bigint) AS at, header, body FROM records_after(stream, last_seen) LIMIT 1000) records HAVING count(*) > 0
$$;

-- One look at a stream for a reader that has the records up to `last_seen`: what is new, for how long to wait for more, and
-- whether no more can come. The run of the reader's environment is there, or it gets no answer.
CREATE FUNCTION look_at_stream(environment text, run text, stream text, last_seen text, wait text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('$http', CASE WHEN refused IS NOT NULL
    THEN json_build_object('status', 400, 'headers', json_build_object('content-type', 'text/plain;charset=UTF-8'), 'rawText', refused)
    ELSE json_build_object('status', 200, 'headers', json_build_object('content-type', 'text/event-stream; charset=utf-8', 'x-stream-version', 'v2'), 'body', json_build_object(
      'events', CASE WHEN got.event IS NULL THEN '[]' ELSE json_build_array(json_build_object('id', CAST(got.last AS text), 'event', 'batch', 'data', got.event)) END,
      'done', r.finished_at IS NOT NULL AND COALESCE(got.last, seen.last) + 1 >= COALESCE(s.next, 0),
      'idleSeconds', COALESCE(CAST(wait AS integer), 60))) END)
  FROM runs r
  CROSS JOIN LATERAL (SELECT CASE WHEN last_seen ~ '^\d{1,15}$' THEN CAST(last_seen AS bigint) ELSE -1 END AS last) seen
  CROSS JOIN LATERAL (SELECT CASE WHEN wait !~ '^-?\d{1,9}$' THEN 'Invalid timeout seconds' WHEN CAST(wait AS integer) < 1 THEN 'Timeout seconds must be greater than 0'
    WHEN CAST(wait AS integer) > 600 THEN 'Timeout seconds must be less than 600' END AS refused) checked
  LEFT JOIN streams s ON s.id = r.id || '/' || stream
  LEFT JOIN LATERAL read_stream(r.id || '/' || stream, seen.last) got ON true
  WHERE r.id = run AND r.environment_id = environment
$$;
