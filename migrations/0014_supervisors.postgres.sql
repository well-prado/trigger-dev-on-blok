-- Whether a caller may move the runs of an environment: with a key of its own, or as a supervisor. A supervisor that checks
-- who its containers are says which environment (`said`) the one that asks is of, and it moves no run of another.
CREATE FUNCTION may_run(caller text, environment text, said text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT caller = environment OR (COALESCE(said, '') IN ('', environment)
    AND EXISTS (SELECT 1 FROM worker_groups g JOIN environments e ON e.id = environment WHERE g.id = caller AND e.type <> 'DEVELOPMENT'))
  );
END
$$;

-- The regions whose runs a group takes: its own and, for the default one, the runs with none (''). Sandboxes, which are no
-- group, take those of the default one.
CREATE FUNCTION regions_of(taker text) RETURNS text[] LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT COALESCE(array_agg(name), '{}') || CASE WHEN taker IS NULL OR bool_or(is_default) THEN ARRAY[''] ELSE '{}' END
  FROM worker_groups WHERE id = taker OR (taker IS NULL AND is_default)
  );
END
$$;

-- Takes a run of any deployed environment that has one ready for the taker. Environments are asked in random order, so a full
-- one does not hold back the others. Only the first may be waited for: whoever `holds` one and waits for another could wait for ever.
CREATE FUNCTION take_deployed_run(taker text, holds boolean DEFAULT false) RETURNS json LANGUAGE plpgsql SET plan_cache_mode = force_generic_plan AS $$
DECLARE
  regions CONSTANT text[] := regions_of(taker);
  environment text;
  taken json;
BEGIN
  FOR environment IN
    WITH RECURSIVE waiting AS (
      SELECT place, (SELECT environment_id FROM runs WHERE execution_status = 'QUEUED' AND COALESCE(region, '') = place ORDER BY environment_id LIMIT 1) AS id FROM unnest(regions) AS place
      UNION ALL
      SELECT place, (SELECT environment_id FROM runs WHERE execution_status = 'QUEUED' AND COALESCE(region, '') = place AND environment_id > w.id ORDER BY environment_id LIMIT 1)
      FROM waiting w WHERE w.id IS NOT NULL
    )
    SELECT e.id FROM (SELECT DISTINCT id FROM waiting) w JOIN environments e ON e.id = w.id WHERE e.type <> 'DEVELOPMENT' ORDER BY random()
  LOOP
    IF holds THEN
      PERFORM 1 FROM environments WHERE id = environment FOR NO KEY UPDATE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
    END IF;
    holds := true;
    taken := take_runs(environment, 1, regions);
    IF json_array_length(taken) > 0 THEN RETURN taken; END IF;
  END LOOP;
  RETURN '[]';
END
$$;

-- The runner of a waiting run was saved, and its place is free. Gives back why it was not taken, or null.
CREATE FUNCTION suspend_run(waiting text, seen text, saved json) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  r runs;
BEGIN
  SELECT * INTO r FROM runs WHERE id = waiting FOR NO KEY UPDATE;
  IF r.snapshot_id <> seen THEN RETURN 'Not the latest snapshot'; END IF;
  IF r.execution_status <> 'EXECUTING_WITH_WAITPOINTS' THEN RETURN 'Status ' || r.execution_status || ' is not checkpointable'; END IF;
  UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'SUSPENDED', note = 'Run was suspended after creating a checkpoint.',
    checkpoint = present_members(json_build_object('id', new_id(''), 'type', saved -> 'type', 'location', saved -> 'location', 'imageRef', saved -> 'imageRef', 'reason', saved -> 'reason', 'digest', saved -> 'digest'))
  WHERE id = waiting;
  RETURN NULL;
END
$$;

-- A runner made from a checkpoint is up and its run goes on. Asked again it answers the same, as the first answer may
-- not have arrived; null when the run is elsewhere.
CREATE FUNCTION continue_suspended_run(waiting text, seen text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  told CONSTANT text := 'Run was continued after being suspended';
  r runs;
BEGIN
  SELECT * INTO r FROM runs WHERE id = waiting FOR NO KEY UPDATE;
  IF r.snapshot_id = seen AND r.execution_status = 'PENDING_EXECUTING' AND r.checkpoint IS NOT NULL THEN
    UPDATE runs SET snapshot_id = DEFAULT, execution_status = 'EXECUTING', note = told WHERE id = waiting RETURNING * INTO r;
  ELSIF r.execution_status <> 'EXECUTING' OR r.note <> told OR seen IS DISTINCT FROM (SELECT id FROM run_snapshots WHERE run_id = waiting ORDER BY number DESC OFFSET 1 LIMIT 1) THEN
    RETURN NULL;
  END IF;
  RETURN json_build_object('snapshot', snapshot_message(r), 'run', run_message(r), 'executionData', execution_message(r));
END
$$;

-- A supervisor gives back a run it took and did not start. `lost` is why its checkpoint is of no use: then the attempt is
-- over and the next one starts afresh. Gives back whether the run goes on; null when it is no longer there to give back.
CREATE FUNCTION give_back_run(taken text, seen text, reason text, lost boolean) RETURNS boolean LANGUAGE sql AS $$
  UPDATE runs r SET snapshot_id = DEFAULT, execution_status = CASE WHEN t.over THEN 'FINISHED' ELSE 'QUEUED' END, status = CASE WHEN lost THEN 'CRASHED' ELSE 'SYSTEM_FAILURE' END,
    note = 'Given back before it started: ' || reason, ready_at = now(), lost_starts = CASE WHEN lost THEN 0 ELSE r.lost_starts + 1 END,
    checkpoint = CASE WHEN NOT lost THEN r.checkpoint END,
    error = CASE WHEN NOT t.over THEN r.error WHEN lost THEN json_build_object('type', 'INTERNAL_ERROR', 'code', 'TASK_RUN_CRASHED', 'message', 'The run could not be restored: ' || reason) ELSE never_started() END
  FROM (SELECT id, CASE WHEN lost THEN attempt >= COALESCE(max_attempts, 1) ELSE lost_starts >= 10 END AS over FROM runs
    WHERE id = taken AND snapshot_id = seen AND execution_status = 'PENDING_EXECUTING' AND (checkpoint IS NOT NULL OR NOT lost) FOR NO KEY UPDATE) t
  WHERE r.id = t.id RETURNING NOT t.over
$$;

CREATE FUNCTION group_message(g worker_groups) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', g.id, 'type', 'MANAGED', 'name', g.name, 'masterQueue', g.name, 'description', g.description, 'hidden', g.hidden,
    'tokenId', (SELECT id FROM worker_group_tokens WHERE group_id = g.id AND NOT is_child), 'organizationId', NULL, 'projectId', NULL,
    'cloudProvider', g.cloud_provider, 'location', g.location, 'region', g.region, 'staticIPs', g.static_ips, 'workloadType', 'CONTAINER', 'enableFastPath', false, 'createdAt', iso(g.created_at))
$$;

-- What an operator asks of the groups: to make one, to make one the region of a project's runs, or to leave a project with
-- none of its own. Gives back the status and the members of the answer.
CREATE FUNCTION change_groups(ask jsonb, token_hash text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  of_project projects;
  g worker_groups;
  token text;
  wants_default CONSTANT boolean := COALESCE(CAST(ask ->> 'makeDefaultForProject' AS boolean), false);
  removes CONSTANT boolean := COALESCE(CAST(ask ->> 'removeDefaultFromProject' AS boolean), false);
  about json;
BEGIN
  -- One at a time: only the first group is the default one.
  LOCK TABLE worker_groups IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO g FROM worker_groups WHERE name = ask ->> 'name';
  IF removes OR wants_default THEN
    IF ask ->> 'projectId' IS NULL THEN
      RETURN json_build_object('status', 400, 'error', 'projectId is required to ' || CASE WHEN removes THEN 'remove default worker group from project' ELSE 'set worker group as default for project' END);
    END IF;
    SELECT * INTO of_project FROM projects WHERE ask ->> 'projectId' IN (id, external_ref) AND deleted_at IS NULL;
    IF of_project.id IS NULL THEN
      RETURN json_build_object('status', 400, 'error', CASE WHEN removes THEN 'failed to remove default worker group from project: ' WHEN g.id IS NOT NULL THEN 'failed to set worker group as default for project: ' ELSE '' END || 'project not found');
    END IF;
    about := json_build_object('id', of_project.id, 'externalRef', of_project.external_ref, 'slug', of_project.slug, 'name', of_project.name);
  END IF;
  IF removes THEN
    UPDATE projects SET default_group_id = NULL WHERE id = of_project.id;
    RETURN json_build_object('status', 200, 'outcome', 'removed default worker group from project', 'project', about);
  ELSIF g.id IS NOT NULL AND NOT wants_default THEN
    RETURN json_build_object('status', 400, 'error', 'worker group already exists', 'workerGroup', group_message(g));
  ELSIF g.id IS NULL THEN
    INSERT INTO worker_groups (name, description, hidden, cloud_provider, location, region, static_ips, is_default)
    SELECT COALESCE(ask ->> 'name', 'worker_group_' || (SELECT count(*) + 1 FROM worker_groups)), ask ->> 'description', COALESCE(CAST(ask ->> 'hidden' AS boolean), false),
      ask ->> 'cloudProvider', ask ->> 'location', ask ->> 'region', ask ->> 'staticIPs', NOT EXISTS (SELECT FROM worker_groups WHERE is_default)
    RETURNING * INTO g;
    INSERT INTO worker_group_tokens (group_id, token_hash) VALUES (g.id, token_hash) RETURNING id INTO token;
  END IF;
  IF wants_default THEN UPDATE projects SET default_group_id = g.id WHERE id = of_project.id; END IF;
  RETURN json_build_object('status', 200, 'workerGroup', group_message(g), 'project', about, 'tokenId', token,
    'outcome', CASE WHEN NOT wants_default THEN 'created new worker group' WHEN token IS NULL THEN 'set existing worker group as default for project' ELSE 'set new worker group as default for project' END);
END
$$;

-- Changes the tokens of a group. The one it replaces still opens the group for `grace` seconds, and only one can be in that
-- time. Gives back the status and the members of the answer; `tokenId` is null when the new token was not kept.
CREATE FUNCTION change_group_tokens(asked text, action text, grace double precision, child text, new_hash text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  main worker_group_tokens;
  made text;
BEGIN
  SELECT * INTO main FROM worker_group_tokens WHERE group_id = asked AND NOT is_child FOR UPDATE;
  IF action = 'delete-child' THEN
    DELETE FROM worker_group_tokens WHERE group_id = asked AND id = child AND is_child;
    IF NOT FOUND THEN RETURN json_build_object('status', 404, 'error', 'child token not found for this worker group'); END IF;
    RETURN json_build_object('status', 200, 'outcome', 'deleted child worker group token');
  ELSIF main.id IS NULL THEN
    RETURN json_build_object('status', 404, 'error', 'worker group not found');
  ELSIF action = 'mint-child' THEN
    INSERT INTO worker_group_tokens (group_id, token_hash, is_child) VALUES (asked, new_hash, true) RETURNING id INTO made;
    RETURN json_build_object('status', 200, 'outcome', 'minted child worker group token', 'tokenId', made);
  ELSIF action = 'revoke-previous' THEN
    UPDATE worker_group_tokens SET previous_hash = NULL, previous_until = NULL WHERE id = main.id;
    RETURN json_build_object('status', 200, 'outcome', 'revoked previous worker group token');
  ELSIF main.previous_until > now() THEN
    RETURN json_build_object('status', 409, 'error', 'previous worker group token is still within its grace period; revoke it first', 'previousTokenValidUntil', iso(main.previous_until));
  END IF;
  UPDATE worker_group_tokens SET token_hash = new_hash, previous_hash = main.token_hash, previous_until = now() + make_interval(secs => grace) WHERE id = main.id RETURNING * INTO main;
  RETURN json_build_object('status', 200, 'outcome', 'rotated worker group token', 'previousTokenValidUntil', iso(main.previous_until));
END
$$;

-- Makes a region the one of a project's runs, if the person is in its organization.
CREATE FUNCTION choose_region(person text, ref text, wanted text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  g worker_groups;
BEGIN
  PERFORM 1 FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
  JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person WHERE p.external_ref = ref AND p.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN json_build_object('status', 404, 'body', json_build_object('error', 'Project not found')); END IF;
  SELECT * INTO g FROM worker_groups WHERE name = wanted AND NOT hidden;
  IF g.id IS NULL THEN
    RETURN json_build_object('status', 400, 'body', json_build_object('error', format('Region ''%s'' not found', wanted),
      'availableRegions', COALESCE((SELECT json_agg(name ORDER BY name) FROM worker_groups WHERE NOT hidden), '[]')));
  END IF;
  UPDATE projects SET default_group_id = g.id WHERE external_ref = ref;
  RETURN json_build_object('status', 200, 'body', json_build_object('id', g.id, 'name', g.name));
END
$$;

-- Who runs this server, beside the operator of its terminal: they may make groups through the API.
CREATE TABLE admins (user_id text PRIMARY KEY);
