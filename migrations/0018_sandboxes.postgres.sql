-- Deployed runs in sandboxes of BLOK Cloud, with no supervisor: a run has a sandbox to itself, which is frozen while the run
-- waits and goes on later with its memory. A sandbox whose run is over waits a while for another of the same deployment
-- and machine, which then starts at once ("warm"). What must be asked of the cloud is a job, queued in the same
-- commit as the move of the run, so a server that dies in between forgets nothing; and asked twice, the cloud does it once.
CREATE TABLE sandboxes (
  -- The cloud takes it once.
  name text PRIMARY KEY,
  -- How its runner calls itself: a new name each time it comes back, by which it knows that it was away.
  runner text NOT NULL,
  cloud_id text UNIQUE,
  -- The run it has, or the last one it had.
  run_id text NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  -- What the run was taken with; replaced when it is taken again after a wait.
  taken json NOT NULL,
  state text NOT NULL DEFAULT 'starting' CHECK (state IN ('starting', 'running', 'freezing', 'frozen', 'resuming', 'removing', 'ended')),
  -- The snapshot for whose wait its runner asked to be saved.
  waits_in text,
  -- Until when its runner, done with its run, waits for the next.
  warm_until timestamptz,
  -- The queue of the job that must ask something of the cloud for it, until it is queued.
  asks text,
  -- Since when it waits for room on a host, until it has some.
  waits_since timestamptz DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_because text
);
CREATE INDEX sandboxes_run ON sandboxes (run_id);
CREATE INDEX sandboxes_live ON sandboxes (state) WHERE state <> 'ended';
CREATE INDEX sandboxes_warm ON sandboxes (environment_id, warm_until) WHERE warm_until IS NOT NULL;
CREATE INDEX sandboxes_asking ON sandboxes (asks) WHERE asks IS NOT NULL;

-- Up to where the cloud's events were read, for its one team.
CREATE TABLE sandbox_cursor (team text PRIMARY KEY, after bigint NOT NULL);

-- Gives a run just taken its sandbox: the frozen one it comes from, a warm one, or a new one.
CREATE FUNCTION place_run(message json) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  run CONSTANT text := message #>> '{run,friendlyId}';
  seen CONSTANT text := message #>> '{snapshot,friendlyId}';
  warm text;
BEGIN
  IF message -> 'checkpoint' IS NOT NULL THEN
    UPDATE sandboxes s SET state = 'resuming', asks = 'sandbox-resumes', waits_since = now(), taken = message, runner = s.name || '-' || lower(right(seen, 8)) WHERE s.cloud_id = message #>> '{checkpoint,location}' AND s.state = 'frozen';
    IF FOUND THEN UPDATE runs SET due_at = now() + interval '1 day' WHERE id = run; ELSE PERFORM give_back_run(run, seen, 'its sandbox is gone', true); END IF;
    RETURN;
  END IF;
  UPDATE sandboxes SET run_id = run, taken = message, warm_until = NULL, waits_in = NULL WHERE name = (
    SELECT s.name FROM sandboxes s WHERE s.environment_id = message #>> '{environment,id}' AND s.warm_until > clock_timestamp() AND s.state = 'running'
      AND s.taken #>> '{deployment,friendlyId}' = message #>> '{deployment,friendlyId}' AND s.taken #>> '{run,machine,name}' = message #>> '{run,machine,name}'
    ORDER BY s.warm_until DESC LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING name INTO warm;
  IF FOUND THEN
    -- Its runner is there and asking. If it does not answer all the same, another takes the run soon.
    UPDATE runs SET due_at = now() + interval '15 seconds' WHERE id = run;
    PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', 'warm:' || warm, 'm', NULL));
  ELSE
    -- A sandbox may wait for a free host. The cloud tells when it starts, and if it never will.
    UPDATE runs SET due_at = now() + interval '1 day' WHERE id = run;
    INSERT INTO sandboxes (name, runner, run_id, environment_id, taken, asks)
    SELECT named, named, run, message #>> '{environment,id}', message, 'sandbox-starts' FROM (VALUES ('runner-' || lower(substr(run, 5)) || '-' || lower(right(seen, 8)))) n (named);
  END IF;
END
$$;

-- Takes the runs that are ready and says what to ask of the cloud for each: start a sandbox, or resume the frozen one. Frozen
-- ones whose run ended meanwhile are removed, and so are those that outlive their run by more than a minute. When a sandbox
-- finds no room for two seconds, one that only waits for its next run makes some, the one that waited longest first.
CREATE FUNCTION take_for_sandboxes(most integer) RETURNS TABLE (name text, queue text) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  message json;
BEGIN
  FOR i IN 1..most LOOP
    message := take_deployed_run(NULL, i > 1) -> 0;
    EXIT WHEN message IS NULL;
    PERFORM place_run(message);
  END LOOP;
  UPDATE sandboxes s SET state = 'removing', asks = 'sandbox-removals', warm_until = NULL FROM runs r
  WHERE s.state IN ('starting', 'running', 'freezing', 'frozen', 'resuming') AND s.cloud_id IS NOT NULL AND r.id = s.run_id AND r.execution_status = 'FINISHED'
    AND (s.state = 'frozen' OR r.finished_at < now() - interval '1 minute');
  UPDATE sandboxes s SET state = 'removing', asks = 'sandbox-removals', warm_until = NULL WHERE s.name IN (
    SELECT w.name FROM sandboxes w WHERE w.warm_until > now() AND w.state = 'running' AND w.cloud_id IS NOT NULL ORDER BY w.warm_until
    LIMIT (SELECT GREATEST(0, count(*) FILTER (WHERE o.waits_since < now() - interval '2 seconds') - count(*) FILTER (WHERE o.state = 'removing')) FROM sandboxes o WHERE o.state <> 'ended')
    FOR UPDATE SKIP LOCKED);
  RETURN QUERY WITH asking AS (SELECT s.name, s.asks FROM sandboxes s WHERE s.asks IS NOT NULL FOR UPDATE SKIP LOCKED)
    UPDATE sandboxes s SET asks = NULL FROM asking a WHERE s.name = a.name RETURNING a.name, a.asks;
END
$$;

-- There is something for `sandboxes/take` to do: only where sandboxes are used, and never for a development run.
CREATE FUNCTION tell_of_sandboxes(environment text) RETURNS void LANGUAGE plpgsql AS $$
#variable_conflict use_column
BEGIN
  PERFORM pg_notify('blok_kv', 'p * {"c": "sandboxes", "m": null}') WHERE EXISTS (SELECT FROM sandbox_cursor) AND EXISTS (SELECT FROM environments WHERE id = environment AND type <> 'DEVELOPMENT');
END
$$;

-- A runner done with its run asks for the next, at first and each time it is told of one. It takes what is ready in its
-- environment, for itself or for whom it fits. Gives back the run it has now, or null. Asked again it answers the same.
CREATE FUNCTION wait_warm(sandbox text, environment text, first boolean) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  answer json;
  message json;
BEGIN
  FOR i IN 0..20 LOOP
    SELECT s.taken INTO answer FROM sandboxes s JOIN runs r ON r.id = s.run_id
    WHERE s.name = sandbox AND s.environment_id = environment AND r.execution_status = 'PENDING_EXECUTING' AND r.snapshot_id = s.taken #>> '{snapshot,friendlyId}';
    IF FOUND THEN RETURN answer; END IF;
    -- Before its own row, in the order of whoever takes runs.
    PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE;
    IF i = 0 AND first THEN
      -- Its answer is held for a second more than this, so no run is given to a runner that goes away.
      UPDATE sandboxes SET state = 'running', warm_until = clock_timestamp() + interval '24 seconds', waits_in = NULL
      WHERE name = sandbox AND environment_id = environment AND state IN ('starting', 'running', 'resuming');
    END IF;
    EXIT WHEN NOT EXISTS (SELECT FROM sandboxes WHERE name = sandbox AND environment_id = environment AND warm_until > clock_timestamp());
    message := take_runs(environment, 1, regions_of(NULL)) -> 0;
    EXIT WHEN message IS NULL;
    PERFORM place_run(message);
    -- It may have been for a frozen one, which the cloud must be asked to resume.
    PERFORM tell_of_sandboxes(environment);
  END LOOP;
  RETURN NULL;
END
$$;

-- A deployed run is ready: a runner that waits in its environment is told or, when none does, `sandboxes/take`, so that
-- nobody waits for the next look of the server. A run that ends or is put away leaves its place to another that waits.
-- Supervisors that wait are told too: each region has either them or the sandboxes.
CREATE FUNCTION tell_of_ready() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  warm CONSTANT text := (SELECT name FROM sandboxes WHERE environment_id = NEW.environment_id AND warm_until > now() AND state = 'running' ORDER BY warm_until DESC LIMIT 1);
BEGIN
  IF EXISTS (SELECT FROM followers WHERE channel = 'supervisors' AND until > now()) THEN PERFORM pg_notify('blok_kv', 'p * {"c": "supervisors", "m": null}'); END IF;
  IF warm IS NOT NULL THEN PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', 'warm:' || warm, 'm', NULL));
  ELSIF NEW.execution_status = 'QUEUED' OR EXISTS (SELECT FROM runs WHERE environment_id = NEW.environment_id AND execution_status = 'QUEUED') THEN PERFORM tell_of_sandboxes(NEW.environment_id);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER tell_of_new AFTER INSERT ON runs FOR EACH ROW WHEN (NEW.execution_status = 'QUEUED') EXECUTE FUNCTION tell_of_ready();
CREATE TRIGGER tell_of_ready AFTER UPDATE ON runs FOR EACH ROW
  WHEN (NEW.execution_status <> OLD.execution_status AND NEW.execution_status IN ('QUEUED', 'FINISHED', 'SUSPENDED')) EXECUTE FUNCTION tell_of_ready();

-- What the runner reads again when it goes on after a wait: where its run is now.
CREATE FUNCTION sandbox_metadata(s sandboxes) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('TRIGGER_RUN_ID', s.run_id, 'TRIGGER_SNAPSHOT_ID', s.taken #>> '{snapshot,friendlyId}', 'TRIGGER_RUNNER_ID', s.runner)
$$;

-- What the cloud is asked for to start a run: its image, its size and what its runner reads from the environment. The disk is what it may write
-- beside its image: hosts take in only as many as could all fill theirs.
CREATE FUNCTION sandbox_request(s sandboxes, team text, origin text, token text, disk_mb integer) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('team_id', team, 'name', s.name, 'image', s.taken -> 'image',
    'cpu', GREATEST(0.25, CAST(m ->> 'cpu' AS numeric)), 'memory_mb', GREATEST(256, CAST(CAST(m ->> 'memory' AS numeric) * 1024 AS integer)), 'disk_mb', disk_mb,
    'timeout_secs', NULL, 'frozen_ttl_secs', NULL, 'labels', json_build_object('organization', s.taken #> '{organization,id}', 'run', s.run_id),
    'metadata', sandbox_metadata(s),
    'env', json_build_object(
      'TRIGGER_ENV_ID', s.environment_id, 'TRIGGER_RUN_ID', s.run_id, 'TRIGGER_SNAPSHOT_ID', s.taken #>> '{snapshot,friendlyId}',
      'TRIGGER_DEPLOYMENT_ID', token, 'TRIGGER_DEPLOYMENT_FRIENDLY_ID', s.taken #>> '{deployment,friendlyId}', 'TRIGGER_DEPLOYMENT_VERSION', s.taken #>> '{backgroundWorker,version}',
      'TRIGGER_SUPERVISOR_API_PROTOCOL', u[1], 'TRIGGER_SUPERVISOR_API_DOMAIN', u[2], 'TRIGGER_SUPERVISOR_API_PORT', COALESCE(u[3], CASE u[1] WHEN 'https' THEN '443' ELSE '80' END),
      'TRIGGER_WORKER_INSTANCE_NAME', 'blok-cloud', 'TRIGGER_RUNNER_ID', '{{sandbox.name}}', 'TRIGGER_METADATA_URL', '{{sandbox.metadata_url}}',
      -- Done with a run, the runner asks here for the next (/connect, /warm-start), under the name of its sandbox.
      'TRIGGER_WARM_START_URL', origin, 'TRIGGER_WORKLOAD_CONTROLLER_ID', '{{sandbox.name}}',
      'TRIGGER_MACHINE_CPU', m ->> 'cpu', 'TRIGGER_MACHINE_MEMORY', m ->> 'memory', 'OTEL_EXPORTER_OTLP_ENDPOINT', origin || '/otel',
      -- An answer is held until there is news (0018, tell_runner), so this is only the pause between two questions.
      'TRIGGER_SNAPSHOT_POLL_INTERVAL_SECONDS', '0.5', 'TRIGGER_DEQUEUED_AT_MS', CAST(CAST(extract(epoch FROM CAST(s.taken ->> 'dequeuedAt' AS timestamptz)) * 1000 AS bigint) AS text),
      'TRIGGER_POD_SCHEDULED_AT_MS', CAST(CAST(extract(epoch FROM clock_timestamp()) * 1000 AS bigint) AS text)))
  FROM (SELECT s.taken #> '{run,machine}' AS m, regexp_match(origin, '^(https?)://([^:/]+)(?::(\d+))?') AS u) read
$$;

-- The cloud would not take a sandbox: its run goes back to the queue. A frozen one that does not come back is of no more use.
CREATE FUNCTION refuse_sandbox(refused text, reason text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  s sandboxes;
BEGIN
  UPDATE sandboxes SET state = 'ended', ended_at = now(), ended_because = reason WHERE name = refused AND state <> 'ended' RETURNING * INTO s;
  RETURN give_back_run(s.run_id, s.taken #>> '{snapshot,friendlyId}', reason, s.taken -> 'checkpoint' IS NOT NULL);
END
$$;

-- What an event of the cloud means for the run, and what to ask next, if anything. An event told again changes nothing.
CREATE FUNCTION see_sandbox(event json) RETURNS TABLE (name text, queue text) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  type CONSTANT text := event ->> 'type';
  s sandboxes;
  r runs;
BEGIN
  SELECT * INTO s FROM sandboxes WHERE name = event ->> 'name' AND state <> 'ended' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  name := s.name;
  IF type IN ('starting', 'running', 'resumed') THEN UPDATE sandboxes SET waits_since = NULL WHERE name = s.name AND waits_since IS NOT NULL; END IF;
  IF type IN ('running', 'resumed', 'freeze_failed') THEN
    UPDATE sandboxes SET state = 'running', cloud_id = event ->> 'sandbox_id' WHERE name = s.name AND state = CASE type WHEN 'running' THEN 'starting' WHEN 'resumed' THEN 'resuming' ELSE 'freezing' END;
    -- From here on its runner has a minute to say so.
    UPDATE runs SET due_at = now() + interval '1 minute' WHERE id = s.run_id AND execution_status = 'PENDING_EXECUTING' AND snapshot_id = s.taken #>> '{snapshot,friendlyId}';
  ELSIF type = 'frozen' AND s.state = 'freezing' THEN
    -- It may wait for something else by now.
    IF (SELECT suspend_run(o.id, o.snapshot_id, json_build_object('type', 'COMPUTE', 'location', s.cloud_id)) FROM runs o WHERE o.id = s.run_id) IS NULL THEN
      UPDATE sandboxes SET state = 'frozen' WHERE name = s.name;
    ELSIF (SELECT o.execution_status FROM runs o WHERE o.id = s.run_id) = 'FINISHED' THEN
      -- Cancelled meanwhile: nothing is left to go on with.
      UPDATE sandboxes SET state = 'removing' WHERE name = s.name;
      queue := 'sandbox-removals';
      RETURN NEXT;
    ELSE
      -- The run went on while its memory was written.
      UPDATE sandboxes SET state = 'resuming', waits_since = now(), runner = s.name || '-' || lower(right((SELECT o.snapshot_id FROM runs o WHERE o.id = s.run_id), 8)) WHERE name = s.name;
      queue := 'sandbox-resumes';
      RETURN NEXT;
    END IF;
  ELSIF type IN ('exited', 'failed', 'removed') THEN
    UPDATE sandboxes SET state = 'ended', ended_at = now(), ended_because = COALESCE(event ->> 'reason', type) WHERE name = s.name;
    -- A run it never started, or did not go on with, is for another; one it left in the middle is given up at once, not in 5 minutes.
    SELECT * INTO r FROM runs WHERE id = s.run_id FOR NO KEY UPDATE;
    IF r.execution_status = 'PENDING_EXECUTING' AND r.snapshot_id = s.taken #>> '{snapshot,friendlyId}' THEN
      PERFORM give_back_run(r.id, r.snapshot_id, COALESCE(event ->> 'reason', type), s.taken -> 'checkpoint' IS NOT NULL);
    ELSIF r.execution_status IN ('EXECUTING', 'EXECUTING_WITH_WAITPOINTS', 'PENDING_CANCEL') AND NOT EXISTS (SELECT 1 FROM sandboxes o WHERE o.run_id = r.id AND o.created_at > s.created_at) THEN
      UPDATE runs SET due_at = now() WHERE id = r.id;
    END IF;
  END IF;
END
$$;

-- Where the images of a project go at the cloud. `registry` is its address without the name of the project.
CREATE TABLE image_repositories (
  project_id text PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
  cloud_id text NOT NULL,
  registry text NOT NULL
);

-- A runner asks for news of its run and the answer is held until there is some. It is told at once what came from elsewhere:
-- a cancellation, or a wait of its task that begins or ends. Never what it did itself: it would read of its next attempt before the answer to its
-- own request, take that for the work of another runner, and stop.
CREATE FUNCTION tell_runner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', channel, 'm', NULL)) FROM followers WHERE channel = 'runner:' || NEW.id AND until > now();
  -- The CLI and the supervisor listen on a socket for the runs they hold (`realtime.socketio` in blok.json).
  PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', 'worker:' || NEW.id, 'm', json_build_object('event', 'run:notify', 'args',
    json_build_array(json_build_object('version', '1', 'run', json_build_object('friendlyId', NEW.id))))))
  WHERE NOT EXISTS (SELECT FROM sandboxes WHERE run_id = NEW.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER tell_runner AFTER UPDATE ON runs FOR EACH ROW
  WHEN (OLD.snapshot_id <> NEW.snapshot_id AND (NEW.execution_status IN ('PENDING_CANCEL', 'EXECUTING_WITH_WAITPOINTS') OR NEW.execution_status = 'EXECUTING' AND OLD.execution_status NOT IN ('PENDING_EXECUTING', 'EXECUTING')))
  EXECUTE FUNCTION tell_runner();

-- No answer is held for a runner about to be frozen: its connection would not survive that.
CREATE FUNCTION let_go_of_runner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', 'runner:' || NEW.run_id, 'm', NULL));
  RETURN NULL;
END
$$;
CREATE TRIGGER let_go_of_runner AFTER UPDATE ON sandboxes FOR EACH ROW
  WHEN (NEW.state = 'freezing' AND OLD.state <> 'freezing') EXECUTE FUNCTION let_go_of_runner();
