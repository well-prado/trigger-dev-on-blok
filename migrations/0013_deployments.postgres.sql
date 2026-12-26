-- A deployment takes a version of the code from its build to an image that runs. PENDING and INSTALLING are for builds
-- started elsewhere; the CLI starts at BUILDING. In DEPLOYING its tasks are known (worker_id) and the image is on its way.
CREATE TABLE deployments (
  id text PRIMARY KEY DEFAULT new_id('deployment_'),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  worker_id text UNIQUE REFERENCES workers (id) ON DELETE SET NULL,
  version text NOT NULL,
  -- Names it in the dashboard's address and in the image's tag.
  short_code text NOT NULL DEFAULT left(new_id(''), 8),
  status text NOT NULL CHECK (status IN ('PENDING', 'INSTALLING', 'BUILDING', 'DEPLOYING', 'DEPLOYED', 'FAILED', 'CANCELED', 'TIMED_OUT')),
  content_hash text NOT NULL,
  runtime text NOT NULL,
  runtime_version text,
  image_reference text NOT NULL,
  image_platform text NOT NULL DEFAULT 'linux/amd64',
  git json,
  -- The caller's own name for what it deploys: deployed once, it is not built again.
  external_id text,
  triggered_by text,
  triggered_via text,
  error json,
  canceled_reason text,
  -- When it is given up, if it is still where it is.
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  built_at timestamptz,
  ended_at timestamptz,
  UNIQUE (environment_id, version),
  UNIQUE (environment_id, short_code)
);
CREATE INDEX deployments_newest ON deployments (environment_id, created_at DESC);
CREATE INDEX deployments_external ON deployments (environment_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX deployments_due ON deployments (due_at) WHERE due_at IS NOT NULL;

-- Every move a deployment may make. The last four statuses have none.
CREATE FUNCTION may_deploy(here text, there text) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE here WHEN 'PENDING' THEN there = 'INSTALLING' WHEN 'INSTALLING' THEN there = 'BUILDING' WHEN 'BUILDING' THEN there = 'DEPLOYING'
      WHEN 'DEPLOYING' THEN there = 'DEPLOYED' ELSE false END
    OR here IN ('PENDING', 'INSTALLING', 'BUILDING', 'DEPLOYING') AND there IN ('FAILED', 'CANCELED', 'TIMED_OUT')
$$;

CREATE FUNCTION check_deployment_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NOT may_deploy(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'deployment % cannot move from % to %', OLD.id, OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'DEPLOYING' THEN NEW.built_at := now(); END IF;
  IF NEW.status IN ('DEPLOYED', 'FAILED', 'CANCELED', 'TIMED_OUT') THEN NEW.ended_at := clock_timestamp(); END IF;
  NEW.due_at := CASE WHEN NEW.status IN ('PENDING', 'INSTALLING') THEN now() + interval '15 minutes' WHEN NEW.status IN ('BUILDING', 'DEPLOYING') THEN now() + interval '8 minutes' END;
  RETURN NEW;
END
$$;
CREATE TRIGGER check_deployment_made BEFORE INSERT ON deployments FOR EACH ROW EXECUTE FUNCTION check_deployment_move();
CREATE TRIGGER check_deployment_move BEFORE UPDATE OF status ON deployments FOR EACH ROW EXECUTE FUNCTION check_deployment_move();

-- What the API tells of a deployment, in a list and as the current one.
CREATE FUNCTION deployment_listed(d deployments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT joined_members(
    json_build_object('id', d.id, 'createdAt', iso(d.created_at), 'shortCode', d.short_code, 'version', d.version, 'runtime', d.runtime,
      'runtimeVersion', d.runtime_version, 'status', d.status, 'deployedAt', CASE WHEN d.status = 'DEPLOYED' THEN iso(d.ended_at) END),
    present_members(json_build_object('git', d.git, 'error', d.error, 'externalId', d.external_id)))
$$;

-- Starts a deployment with the next version, or gives {"problem": why not}. One at a time in an environment, so two get two versions.
CREATE FUNCTION start_deployment(environment text, registry text, options jsonb, platform text DEFAULT 'linux/amd64') RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  about record;
  wanted text := NULLIF(trim(options ->> 'externalId'), '');
  asked text := COALESCE(options ->> 'runtime', 'node-24');
  force boolean := COALESCE(CAST(options ->> 'force' AS boolean), false);
  going deployments;
  canceled json := '[]';
  made deployments;
  numbered text;
  code text := left(new_id(''), 8);
BEGIN
  SELECT e.type, e.organization_id, e.current_worker_id, p.external_ref INTO about FROM environments e JOIN projects p ON p.id = e.project_id
  WHERE e.id = environment FOR NO KEY UPDATE OF e;
  IF about.type = 'DEVELOPMENT' THEN RETURN json_build_object('problem', 'development'); END IF;
  IF asked NOT IN ('node', 'node-22', 'node-24', 'node-26', 'experimental-node-24', 'experimental-node-26', 'bun', 'bun-legacy', 'bun-1.4') THEN
    RETURN json_build_object('problem', 'runtime');
  END IF;
  IF registry IS NULL THEN RETURN json_build_object('problem', 'registry'); END IF;
  IF force AND wanted IS NULL THEN RETURN json_build_object('problem', 'force'); END IF;

  IF wanted IS NOT NULL AND force THEN
    WITH stopped AS (
      UPDATE deployments SET status = 'CANCELED', canceled_reason = 'Superseded by a new deploy with --force for external id "' || wanted || '"'
      WHERE environment_id = environment AND external_id = wanted AND ended_at IS NULL RETURNING version, short_code, created_at
    )
    SELECT COALESCE(json_agg(json_build_object('version', version, 'shortCode', short_code) ORDER BY created_at DESC), '[]') INTO canceled FROM stopped;
  ELSIF wanted IS NOT NULL THEN
    SELECT * INTO going FROM deployments WHERE environment_id = environment AND external_id = wanted AND (ended_at IS NULL OR status = 'DEPLOYED')
    ORDER BY ended_at IS NULL DESC, created_at DESC LIMIT 1;
    IF going.ended_at IS NOT NULL THEN
      RETURN joined_members(deployment_made(going), json_build_object('outcome', 'existing', 'isPromoted', COALESCE(going.worker_id = about.current_worker_id, false)));
    ELSIF going.id IS NOT NULL THEN
      RETURN json_build_object('problem', 'going', 'version', going.version);
    END IF;
  END IF;

  SELECT next_version((SELECT version FROM deployments WHERE environment_id = environment ORDER BY created_at DESC LIMIT 1)) INTO numbered;
  INSERT INTO deployments (environment_id, version, short_code, status, content_hash, runtime, image_reference, image_platform, git, external_id, triggered_by, triggered_via)
  VALUES (environment, numbered, code, COALESCE(options ->> 'initialStatus', 'BUILDING'), options ->> 'contentHash',
    CASE asked WHEN 'node' THEN 'node-24' ELSE replace(asked, 'experimental-', '') END,
    registry || '/' || about.external_ref || ':' || numbered || '.' || lower(about.type) || '.' || code, platform, options -> 'gitMeta', wanted,
    (SELECT user_id FROM organization_members WHERE organization_id = about.organization_id AND user_id = options ->> 'userId'), options ->> 'triggeredVia')
  RETURNING * INTO made;
  RETURN joined_members(deployment_made(made), json_build_object('outcome', 'created', 'canceledDeployments', canceled,
    -- The CLI asks for these three even when it builds the image itself.
    'externalBuildData', json_build_object('buildId', '-', 'projectId', '-', 'buildToken', '-')));
END
$$;

CREATE FUNCTION deployment_made(d deployments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT present_members(json_build_object('id', d.id, 'contentHash', d.content_hash, 'shortCode', d.short_code, 'version', d.version, 'imageTag', d.image_reference,
    'imagePlatform', d.image_platform, 'supportsMachineImages', true, 'externalId', d.external_id))
$$;

-- Stores the tasks the image says it holds. Sent again, it gives the same worker back; null when the deployment is not being built.
CREATE FUNCTION index_deployment(environment text, deployment text, about jsonb, tasks jsonb, queue_list jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  d deployments;
  worker workers;
BEGIN
  PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE;
  SELECT * INTO d FROM deployments WHERE environment_id = environment AND id = deployment;
  IF d.worker_id IS NOT NULL THEN
    SELECT * INTO worker FROM workers WHERE id = d.worker_id;
  ELSIF d.status = 'BUILDING' THEN
    worker := store_worker(environment, d.version, about, tasks, false);
    PERFORM store_queues(environment, queue_list);
    UPDATE deployments SET status = 'DEPLOYING', worker_id = worker.id, runtime_version = about ->> 'runtimeVersion' WHERE id = d.id;
  ELSE
    RETURN NULL;
  END IF;
  RETURN json_build_object('id', worker.id, 'version', worker.version, 'contentHash', worker.content_hash, 'warnings', json_build_array());
END
$$;

-- Makes a deployed version the one new runs get. Gives back why it did not, or null.
CREATE FUNCTION promote_deployment(environment text, wanted_version text, may_go_back boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  here text;
  d deployments;
BEGIN
  SELECT w.version INTO here FROM environments e LEFT JOIN workers w ON w.id = e.current_worker_id WHERE e.id = environment FOR NO KEY UPDATE OF e;
  SELECT * INTO d FROM deployments WHERE environment_id = environment AND version = wanted_version;
  IF d.id IS NULL THEN RETURN 'Deployment not found'; END IF;
  IF d.worker_id IS NULL THEN RETURN 'Deployment is not associated with a worker and cannot be promoted.'; END IF;
  IF d.status <> 'DEPLOYED' THEN RETURN 'Deployment must be in the DEPLOYED state to be promoted.'; END IF;
  IF here = d.version THEN RETURN 'Deployment is already the current deployment.'; END IF;
  IF NOT may_go_back AND CAST(string_to_array(here, '.') AS integer[]) > CAST(string_to_array(d.version, '.') AS integer[]) THEN
    RETURN 'Cannot promote a deployment that is older than the current deployment.';
  END IF;
  UPDATE environments SET current_worker_id = d.worker_id WHERE id = environment;
  PERFORM sync_schedules(environment, d.worker_id);
  PERFORM sync_webhooks(environment, d.worker_id);
  PERFORM release_runs(environment);
  RETURN NULL;
END
$$;

-- The image is where it runs from: the deployment is done. Done again, it changes nothing. Gives back why it did not, or null.
CREATE FUNCTION finalize_deployment(environment text, deployment text, digest text, promote boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  d deployments;
  problem text;
BEGIN
  PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE;
  SELECT * INTO d FROM deployments WHERE environment_id = environment AND id = deployment FOR NO KEY UPDATE;
  IF d.id IS NULL THEN RETURN 'Deployment not found'; END IF;
  IF d.worker_id IS NULL THEN RETURN 'Worker deployment does not have a worker'; END IF;
  IF d.status = 'DEPLOYED' THEN RETURN NULL; END IF;
  IF d.status <> 'DEPLOYING' THEN RETURN 'Worker deployment is not in DEPLOYING status'; END IF;
  UPDATE deployments SET status = 'DEPLOYED', image_reference = image_reference || CASE WHEN trim(digest) ~ '^sha256:[a-f0-9]{64}$' THEN '@' || trim(digest) ELSE '' END
  WHERE id = d.id;
  UPDATE workers SET ready = true WHERE id = d.worker_id;
  -- Runs that asked for this very version, or for a deployment of this name, may start.
  PERFORM release_parked(environment, d.external_id);
  PERFORM release_runs(environment);
  IF promote THEN
    problem := promote_deployment(environment, d.version, false);
    IF problem IS NULL THEN PERFORM clear_skew_thresholds_above(environment, d.version); END IF;
    RETURN problem;
  END IF;
  RETURN NULL;
END
$$;
