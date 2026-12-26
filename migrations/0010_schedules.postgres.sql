-- A schedule starts a run of its task at the times of a cron. Someone makes it through the API (IMPERATIVE), or the code
-- of the task holds it (DECLARATIVE). It runs in one or more environments: each has its own next time.
CREATE TABLE schedules (
  id text PRIMARY KEY DEFAULT new_id('sched_'),
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('DECLARATIVE', 'IMPERATIVE')),
  task text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  -- The caller's own name for it, or one made here (`own_key` is false), never shown.
  key text NOT NULL,
  own_key boolean NOT NULL DEFAULT false,
  external_id text,
  cron text NOT NULL,
  description text NOT NULL,
  timezone text NOT NULL,
  -- How far a run may be moved from its time, so that schedules at the same minute do not all start at once.
  window_seconds integer,
  window_percent integer,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (project_id, key)
);

CREATE TABLE schedule_instances (
  id text PRIMARY KEY DEFAULT new_id(''),
  schedule_id text NOT NULL REFERENCES schedules (id) ON DELETE CASCADE,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  -- Goes up with every change of its times, so a clock that read an older one changes nothing.
  revision integer NOT NULL DEFAULT 1,
  -- Its next times are after this one.
  planned_from timestamptz NOT NULL DEFAULT now(),
  -- The next time of the cron, null until the clock works it out, and the last one that started a run.
  next_at timestamptz,
  last_at timestamptz,
  -- When the clock must look at it: `next_at` moved within the window, or at once.
  due_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (schedule_id, environment_id)
);
CREATE INDEX schedule_instances_due ON schedule_instances (due_at);
CREATE INDEX schedule_instances_environment ON schedule_instances (environment_id);

-- What schedules/show needs to tell a schedule through the API.
CREATE FUNCTION schedule_facts(s schedules, environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', s.id, 'type', s.type, 'task', s.task, 'active', s.active, 'key', s.key, 'ownKey', s.own_key, 'externalId', s.external_id,
    'cron', s.cron, 'description', s.description, 'timezone', s.timezone, 'windowSeconds', s.window_seconds, 'windowPercent', s.window_percent,
    'environmentId', environment, 'environments', (
      SELECT json_agg(json_build_object('id', e.id, 'type', e.type) ORDER BY i.created_at, e.id)
      FROM schedule_instances i JOIN environments e ON e.id = i.environment_id WHERE i.schedule_id = s.id
    ))
$$;

-- The schedule an environment may see: by its id, or by its key.
CREATE FUNCTION find_schedule(environment text, wanted text) RETURNS schedules LANGUAGE sql STABLE AS $$
  SELECT s.* FROM schedules s JOIN environments e ON e.project_id = s.project_id
  WHERE e.id = environment AND CASE WHEN starts_with(wanted, 'sched_') THEN s.id = wanted ELSE s.key = wanted END
    AND EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = s.id AND i.environment_id = environment)
$$;

-- Times worked out before a change of the cron are no longer right.
CREATE FUNCTION after_schedule_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE schedule_instances SET revision = revision + 1, planned_from = now(), next_at = NULL, last_at = NULL, due_at = now() WHERE schedule_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER after_schedule_change AFTER UPDATE ON schedules FOR EACH ROW
  WHEN ((OLD.cron, OLD.timezone, OLD.window_seconds, OLD.window_percent) IS DISTINCT FROM (NEW.cron, NEW.timezone, NEW.window_seconds, NEW.window_percent))
  EXECUTE FUNCTION after_schedule_change();

-- Makes a schedule, or changes the one named by `wanted` (its id or key, as in a URL) or by the caller's own `key`.
-- Gives back {"schedule": facts}, or {"problem": why nothing changed}.
CREATE FUNCTION save_schedule(environment text, wanted text, given_key text, create_only boolean, start_active boolean, options jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  project text;
  source text;
  found schedules;
  saved schedules;
BEGIN
  -- One change at a time in a project, so two calls with one key make one schedule.
  SELECT p.id INTO project FROM projects p JOIN environments e ON e.project_id = p.id WHERE e.id = environment FOR NO KEY UPDATE OF p;
  SELECT * INTO found FROM schedules s WHERE s.project_id = project
    AND CASE WHEN wanted IS NULL THEN s.key = given_key WHEN starts_with(wanted, 'sched_') THEN s.id = wanted ELSE s.key = wanted END;
  IF wanted IS NOT NULL AND found.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = found.id AND i.environment_id = environment) THEN
    RETURN json_build_object('problem', 'hidden');
  END IF;
  IF create_only AND found.id IS NOT NULL THEN RETURN json_build_object('problem', 'taken'); END IF;
  SELECT t.trigger_source INTO source FROM worker_tasks t JOIN workers w ON w.id = t.worker_id JOIN environments e ON e.id = w.environment_id
  WHERE e.project_id = project AND t.task = options ->> 'task' ORDER BY w.created_at DESC LIMIT 1;
  IF source IS NULL THEN RETURN json_build_object('problem', 'unknown_task'); END IF;
  IF source <> 'SCHEDULED' THEN RETURN json_build_object('problem', 'not_scheduled'); END IF;
  IF EXISTS (SELECT 1 FROM environments e WHERE e.id = environment AND e.archived_at IS NOT NULL) THEN RETURN json_build_object('problem', 'archived'); END IF;
  IF wanted IS NULL AND EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = found.id AND i.environment_id <> environment) THEN
    RETURN json_build_object('problem', 'elsewhere');
  END IF;
  IF found.type = 'DECLARATIVE' THEN RETURN json_build_object('problem', 'declarative'); END IF;

  IF found.id IS NULL THEN
    INSERT INTO schedules (project_id, type, task, active, key, own_key, external_id, cron, description, timezone, window_seconds, window_percent)
    VALUES (project, 'IMPERATIVE', options ->> 'task', start_active, COALESCE(given_key, new_id('')), given_key IS NOT NULL, options ->> 'externalId', options ->> 'cron',
      options ->> 'description', options ->> 'timezone', CAST(options ->> 'windowSeconds' AS integer), CAST(options ->> 'windowPercent' AS integer))
    RETURNING * INTO saved;
  ELSE
    -- The task of a schedule never changes, as on the official server.
    UPDATE schedules SET external_id = options ->> 'externalId', cron = options ->> 'cron', description = options ->> 'description', timezone = options ->> 'timezone',
      window_seconds = CAST(options ->> 'windowSeconds' AS integer), window_percent = CAST(options ->> 'windowPercent' AS integer)
    WHERE id = found.id RETURNING * INTO saved;
    DELETE FROM schedule_instances WHERE schedule_id = saved.id AND environment_id <> environment;
  END IF;
  INSERT INTO schedule_instances (schedule_id, environment_id) VALUES (saved.id, environment) ON CONFLICT DO NOTHING;
  RETURN json_build_object('schedule', schedule_facts(saved, environment));
END
$$;

-- The schedules of an environment follow the code of one worker: a new one is made, a changed one keeps its id, one no longer there is gone.
CREATE FUNCTION sync_schedules(environment text, worker text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  project text;
BEGIN
  SELECT p.id INTO project FROM projects p JOIN environments e ON e.project_id = p.id WHERE e.id = environment FOR NO KEY UPDATE OF p;
  CREATE TEMPORARY TABLE IF NOT EXISTS declared (task text, cron text, description text, timezone text, "windowSeconds" integer, "windowPercent" integer) ON COMMIT DROP;
  TRUNCATE declared;
  INSERT INTO declared SELECT t.task, s.* FROM worker_tasks t,
    jsonb_to_record(t.schedule) AS s (cron text, description text, timezone text, "windowSeconds" integer, "windowPercent" integer) WHERE t.worker_id = worker AND t.schedule IS NOT NULL;
  DELETE FROM schedule_instances i USING schedules s
  WHERE s.id = i.schedule_id AND i.environment_id = environment AND s.type = 'DECLARATIVE' AND s.task NOT IN (SELECT task FROM declared);
  DELETE FROM schedules s WHERE s.project_id = project AND s.type = 'DECLARATIVE' AND NOT EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = s.id);
  UPDATE schedules s SET cron = d.cron, description = d.description, timezone = d.timezone, window_seconds = d."windowSeconds", window_percent = d."windowPercent"
  FROM declared d, schedule_instances i WHERE s.task = d.task AND s.type = 'DECLARATIVE' AND i.schedule_id = s.id AND i.environment_id = environment;
  WITH made AS (
    INSERT INTO schedules (project_id, type, task, key, cron, description, timezone, window_seconds, window_percent)
    SELECT project, 'DECLARATIVE', d.task, new_id(''), d.cron, d.description, d.timezone, d."windowSeconds", d."windowPercent" FROM declared d
    WHERE NOT EXISTS (SELECT 1 FROM schedules s JOIN schedule_instances i ON i.schedule_id = s.id WHERE s.type = 'DECLARATIVE' AND s.task = d.task AND i.environment_id = environment)
    RETURNING id
  )
  INSERT INTO schedule_instances (schedule_id, environment_id) SELECT id, environment FROM made;
END
$$;

-- What the clock must look at now: schedules whose time came, and those with no next time yet. Times are milliseconds.
CREATE FUNCTION due_schedules(most integer) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', i.id, 'revision', i.revision, 'scheduleId', s.id, 'type', s.type, 'task', s.task, 'key', s.key, 'externalId', s.external_id,
    'cron', s.cron, 'timezone', s.timezone, 'windowSeconds', s.window_seconds, 'windowPercent', s.window_percent, 'environmentId', e.id,
    'now', milliseconds(clock_timestamp()), 'createdAt', milliseconds(i.created_at), 'plannedFrom', milliseconds(i.planned_from),
    'nextAt', milliseconds(i.next_at), 'dueAt', milliseconds(i.due_at), 'lastAt', milliseconds(i.last_at),
    'gone', e.archived_at IS NOT NULL OR p.deleted_at IS NOT NULL OR o.deleted_at IS NOT NULL,
    'starts', s.active AND (e.type <> 'DEVELOPMENT' OR COALESCE(e.worker_seen_at > now() - interval '1 minute', false)))), '[]')
  FROM (SELECT * FROM schedule_instances WHERE due_at <= now() ORDER BY due_at LIMIT most) i
  JOIN schedules s ON s.id = i.schedule_id JOIN environments e ON e.id = i.environment_id
  JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = p.organization_id
$$;

-- Starts the runs whose time came and stores the next times. One that changed since it was read is left for the next
-- second, so a time starts one run even with two clocks. Gives back how many it moved.
CREATE FUNCTION advance_schedules(plans jsonb) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  plan record;
  advanced integer := 0;
BEGIN
  FOR plan IN SELECT * FROM jsonb_to_recordset(plans) AS p (id text, revision integer, "environmentId" text, "nextAt" timestamptz, "dueAt" timestamptz, "lastAt" timestamptz, run jsonb)
    ORDER BY p.id LOOP
    UPDATE schedule_instances i SET revision = i.revision + 1, planned_from = COALESCE(plan."nextAt", i.planned_from), next_at = plan."nextAt",
      last_at = plan."lastAt", due_at = COALESCE(plan."dueAt", 'infinity')
    WHERE i.id = plan.id AND i.revision = plan.revision;
    IF FOUND THEN
      advanced := advanced + 1;
      IF jsonb_typeof(plan.run) = 'object' THEN PERFORM start_runs(plan."environmentId", NULL, jsonb_build_array(plan.run || '{"source": "schedule"}')); END IF;
    END IF;
  END LOOP;
  RETURN advanced;
END
$$;
