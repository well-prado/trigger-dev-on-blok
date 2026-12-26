-- The oldest version the sessions of an environment, or of one of its tasks, may stay on. Older ones move to the current
-- version the next time they are used. An empty task is the environment's own threshold.
CREATE TABLE skew_thresholds (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL DEFAULT '',
  version text NOT NULL,
  set_by text NOT NULL CHECK (set_by IN ('user', 'api')),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, task)
);
CREATE TABLE skew_threshold_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('set', 'cleared', 'cleared-by-rollback')),
  version text NOT NULL,
  current_version text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX skew_threshold_changes_environment ON skew_threshold_changes (environment_id, id DESC);

-- A version as numbers, to compare: 20261224.10 comes after 20261224.9.
CREATE FUNCTION version_order(version text) RETURNS numeric[] LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CAST(string_to_array(version, '.') AS numeric[])
$$;

CREATE FUNCTION skew_message(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH shown AS (
    SELECT t.task, json_build_object('version', t.version, 'setAt', iso(t.set_at), 'setBy', json_build_object('type', t.set_by), 'deploymentId', d.id) AS message
    FROM skew_thresholds t LEFT JOIN deployments d ON d.environment_id = t.environment_id AND d.version = t.version WHERE t.environment_id = environment
  )
  SELECT json_build_object(
    'currentVersion', (SELECT d.version FROM environments e JOIN deployments d ON d.worker_id = e.current_worker_id WHERE e.id = environment),
    'threshold', (SELECT message FROM shown WHERE task = ''),
    'tasks', COALESCE((SELECT json_object_agg(task, message ORDER BY task COLLATE "C") FROM shown WHERE task <> ''), '{}'))
$$;

-- Sets a threshold, or clears it when no version is given. Gives back why it did not as {"status", "problem"}, or null.
CREATE FUNCTION change_skew_threshold(environment text, of_task text, wanted text, by_whom text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  about record;
  here text;
  before text;
BEGIN
  SELECT e.type, e.current_worker_id INTO about FROM environments e WHERE e.id = environment FOR NO KEY UPDATE;
  IF about.type = 'DEVELOPMENT' THEN
    RETURN json_build_object('status', 400, 'problem', 'Skew protection thresholds don''t apply to development environments.');
  END IF;
  SELECT version INTO here FROM deployments WHERE environment_id = environment AND worker_id = about.current_worker_id;
  SELECT version INTO before FROM skew_thresholds WHERE environment_id = environment AND task = of_task;
  IF wanted IS NULL THEN
    DELETE FROM skew_thresholds WHERE environment_id = environment AND task = of_task;
    INSERT INTO skew_threshold_changes (environment_id, task, kind, version, current_version) SELECT environment, of_task, 'cleared', before, here WHERE before IS NOT NULL;
    PERFORM signal_skew_thresholds(environment);
    RETURN NULL;
  END IF;

  IF wanted !~ '^\d+(\.\d+)*$' THEN
    RETURN json_build_object('status', 400, 'problem', format('"%s" isn''t a deployment version. Versions look like 20261108.5.', wanted));
  ELSIF NOT EXISTS (SELECT FROM deployments WHERE environment_id = environment AND version = wanted AND status = 'DEPLOYED') THEN
    RETURN json_build_object('status', 404, 'problem', format('No deployed deployment with version %s in this environment.', wanted));
  ELSIF here IS NULL THEN
    RETURN json_build_object('status', 409, 'problem', format('This environment has no current deployment. Promote %s first.', wanted));
  ELSIF version_order(here) < version_order(wanted) THEN
    RETURN json_build_object('status', 409, 'problem', format('The current deployment (%s) is below %s. Promote it first: sessions move to the current deployment, so a threshold can''t be above it.', here, wanted));
  ELSIF of_task <> '' AND NOT EXISTS (SELECT FROM worker_tasks WHERE worker_id = about.current_worker_id AND task = of_task) THEN
    RETURN json_build_object('status', 404, 'problem', format('No task "%s" in the current deployment (%s).', of_task, here));
  ELSIF of_task <> '' AND before IS NULL AND (SELECT count(*) FROM skew_thresholds WHERE environment_id = environment AND task <> '') >= 50 THEN
    RETURN json_build_object('status', 409, 'problem', 'At most 50 tasks in an environment can have their own skew protection threshold. Clear one first, or set the environment''s threshold.');
  END IF;
  IF before IS DISTINCT FROM wanted THEN
    INSERT INTO skew_thresholds (environment_id, task, version, set_by) VALUES (environment, of_task, wanted, by_whom)
    ON CONFLICT (environment_id, task) DO UPDATE SET version = excluded.version, set_by = excluded.set_by, set_at = excluded.set_at;
    INSERT INTO skew_threshold_changes (environment_id, task, kind, version, current_version) VALUES (environment, of_task, 'set', wanted, here);
    PERFORM signal_skew_thresholds(environment);
  END IF;
  RETURN NULL;
END
$$;

-- A version was made current. Sessions move to it, so no threshold may be above it: one that goes back clears those. Says
-- which, or null.
CREATE FUNCTION clear_skew_thresholds_above(environment text, here text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  cleared json;
BEGIN
  WITH gone AS (
    DELETE FROM skew_thresholds WHERE environment_id = environment AND version_order(version) > version_order(here) RETURNING task, version
  ), noted AS (
    INSERT INTO skew_threshold_changes (environment_id, task, kind, version, current_version) SELECT environment, task, 'cleared-by-rollback', version, here FROM gone
  )
  SELECT json_build_object('threshold', (SELECT json_build_object('version', version) FROM gone WHERE task = ''),
    'tasks', COALESCE((SELECT json_object_agg(task, json_build_object('version', version) ORDER BY task COLLATE "C") FROM gone WHERE task <> ''), '{}'))
  INTO cleared WHERE EXISTS (SELECT FROM gone);
  PERFORM signal_skew_thresholds(environment);
  RETURN cleared;
END
$$;
