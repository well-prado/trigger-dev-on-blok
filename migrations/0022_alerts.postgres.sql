-- Alerts: a project's channels say what they want to be told of, and each thing told to a channel is a row. The row is made
-- in the commit of the run or deployment it tells of, so none is lost and no run waits for it to be sent.
-- The Slack workspaces an organization connected. A channel keeps to the connection it was made with, so one that was made
-- again leaves the older ones here.
CREATE TABLE slack_integrations (
  id text PRIMARY KEY DEFAULT new_id('org_integration_'),
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  team_id text,
  team_name text,
  -- The header a message is sent with, the bot's, and the one its channels are read with: the person's sees the private ones they
  -- are in, and is the bot's when Slack gave none. Both are bound to the organization.
  sealed_sender text NOT NULL,
  sealed_reader text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX slack_integrations_organization ON slack_integrations (organization_id, created_at DESC);

-- A person sent to Slack to connect a workspace: 10 minutes, once, and only back in the same browser.
CREATE TABLE slack_visits (
  state_hash text PRIMARY KEY,
  browser_hash text NOT NULL,
  user_id text NOT NULL,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  return_to text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX slack_visits_expires ON slack_visits (expires_at);

CREATE TABLE alert_channels (
  id text PRIMARY KEY DEFAULT new_id('alert_channel_'),
  project_id text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('email', 'webhook', 'slack')),
  -- An e-mail address, where the webhook is posted, or the id of the Slack channel.
  address text NOT NULL,
  slack_channel_name text,
  slack_integration_id text REFERENCES slack_integrations (id) ON DELETE SET NULL,
  -- What a webhook is signed with (the others have an empty one), and a keyed hash of it, by which a channel just like it is known.
  sealed_secret text NOT NULL,
  secret_mark text NOT NULL,
  alert_types text[] NOT NULL,
  environment_types text[] NOT NULL,
  -- The caller's own name for it: asked for again, the channel is changed.
  own_key text,
  enabled boolean NOT NULL DEFAULT true,
  -- Mails about runs are few: one more is sent only while this is no more than 10 s ahead, and moves it by 2.5 s.
  mails_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, own_key)
);

CREATE TABLE alerts (
  id text PRIMARY KEY DEFAULT new_id('alert_'),
  channel_id text NOT NULL REFERENCES alert_channels (id) ON DELETE CASCADE,
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('run_failure', 'deployment_success', 'deployment_failure', 'error_group', 'alert_raised')),
  run_id text,
  deployment_id text,
  -- What an error_group alert tells, as it was when it was noticed.
  error json,
  -- The monitoring alert that was raised, and by what.
  raised json,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'failed', 'dropped')),
  tries integer NOT NULL DEFAULT 0,
  -- When it is handed out to be sent, once more if whoever had it never said how it went.
  due_at timestamptz DEFAULT now(),
  problem text,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK ((due_at IS NULL) = (state <> 'pending'))
);
CREATE INDEX alerts_due ON alerts (due_at) WHERE due_at IS NOT NULL;
CREATE INDEX alerts_channel ON alerts (channel_id, created_at DESC);

-- Up to when the errors of a project were looked at, and when they are again. Only projects with a channel that asks for it.
CREATE TABLE error_watches (
  project_id text PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE INDEX error_watches_due ON error_watches (due_at);

CREATE FUNCTION alert_channels_for(environment text, wanted text) RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT c.id FROM environments e
  JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
  JOIN alert_channels c ON c.project_id = p.id AND c.enabled AND wanted = ANY (c.alert_types) AND e.type = ANY (c.environment_types)
  WHERE e.id = environment
$$;

CREATE FUNCTION alert_of_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO alerts (channel_id, environment_id, type, run_id) SELECT channel, NEW.environment_id, 'run_failure', NEW.id FROM alert_channels_for(NEW.environment_id, 'run_failure') channel;
  RETURN NULL;
END $$;
CREATE TRIGGER alert_of_run AFTER UPDATE ON runs FOR EACH ROW
  WHEN (NEW.status IN ('FAILED', 'CRASHED', 'SYSTEM_FAILURE', 'TIMED_OUT') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION alert_of_run();

CREATE FUNCTION alert_of_deployment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  told text := CASE NEW.status WHEN 'DEPLOYED' THEN 'deployment_success' ELSE 'deployment_failure' END;
BEGIN
  INSERT INTO alerts (channel_id, environment_id, type, deployment_id) SELECT channel, NEW.environment_id, told, NEW.id FROM alert_channels_for(NEW.environment_id, told) channel;
  RETURN NULL;
END $$;
CREATE TRIGGER alert_of_deployment AFTER UPDATE ON deployments FOR EACH ROW
  WHEN (NEW.status IN ('DEPLOYED', 'FAILED', 'TIMED_OUT') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION alert_of_deployment();

-- Makes a channel, or changes the one with the caller's key. With no key, one just like it that is there already is given back.
-- What it says: the channel, without its secret, or the problem.
CREATE FUNCTION save_alert_channel(project text, said json) RETURNS alert_channels LANGUAGE plpgsql AS $$
DECLARE
  c alert_channels;
  own text := NULLIF(said ->> 'key', '');
  types text[] := ARRAY(SELECT json_array_elements_text(said -> 'alertTypes'));
  stages text[] := COALESCE(NULLIF(ARRAY(SELECT json_array_elements_text(CASE json_typeof(said -> 'environmentTypes') WHEN 'array' THEN said -> 'environmentTypes' ELSE '[]' END)), '{}'), '{STAGING,PRODUCTION}');
BEGIN
  -- One at a time, so that two calls alike make one channel.
  PERFORM 1 FROM projects WHERE id = project FOR NO KEY UPDATE;
  IF own IS NULL THEN
    SELECT * INTO c FROM alert_channels a WHERE a.project_id = project AND a.enabled AND a.name = said ->> 'name' AND a.kind = said ->> 'kind' AND a.address = said ->> 'address'
      AND a.slack_integration_id IS NOT DISTINCT FROM said ->> 'integrationId' AND a.alert_types = types AND a.environment_types = stages AND (said ->> 'ownSecret' <> 'true' OR a.secret_mark = said ->> 'secretMark') ORDER BY a.created_at LIMIT 1;
  END IF;
  IF c.id IS NULL THEN
    INSERT INTO alert_channels (project_id, name, kind, address, slack_channel_name, slack_integration_id, sealed_secret, secret_mark, alert_types, environment_types, own_key)
    VALUES (project, said ->> 'name', said ->> 'kind', said ->> 'address', said ->> 'channelName', said ->> 'integrationId', said ->> 'sealedSecret', said ->> 'secretMark', types, stages, own)
    ON CONFLICT (project_id, own_key) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, address = EXCLUDED.address,
      slack_channel_name = EXCLUDED.slack_channel_name, slack_integration_id = EXCLUDED.slack_integration_id, sealed_secret = EXCLUDED.sealed_secret,
      secret_mark = EXCLUDED.secret_mark, alert_types = EXCLUDED.alert_types, environment_types = EXCLUDED.environment_types, enabled = true
    RETURNING * INTO c;
  END IF;
  IF 'error_group' = ANY (types) THEN INSERT INTO error_watches (project_id) VALUES (project) ON CONFLICT DO NOTHING; END IF;
  RETURN c;
END $$;

-- The connection a Slack channel is written to with: its own, even after it was removed, or else the organization's newest.
CREATE FUNCTION slack_integration_for(organization text, wanted text DEFAULT NULL) RETURNS slack_integrations LANGUAGE sql STABLE AS $$
  SELECT i FROM slack_integrations i WHERE i.organization_id = organization AND (wanted IS NULL OR i.id = wanted) ORDER BY i.deleted_at IS NOT NULL, i.created_at DESC LIMIT 1
$$;

-- Where a person who wants to connect Slack goes: back at once when a workspace is connected, or to `asks`, the page where Slack
-- asks them. Nothing when the project is not theirs. `wanted` is where they said to go back to, taken only when it is here.
CREATE FUNCTION connect_slack(person text, organization_slug text, project_slug text, environment_slug text, page text, wanted text, again boolean, state text, browser text, asks text)
RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  organization text;
  back text := CASE WHEN wanted ~ '^/([^/]|$)' AND wanted !~ '[[:cntrl:]\\]' THEN wanted ELSE format('/orgs/%s/projects/%s/env/%s/%s', organization_slug, project_slug, environment_slug, page) END;
BEGIN
  SELECT o.id INTO organization FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person
  JOIN projects p ON p.organization_id = o.id AND p.slug = project_slug AND p.deleted_at IS NULL
  WHERE o.slug = organization_slug AND o.deleted_at IS NULL AND EXISTS (SELECT 1 FROM environments e WHERE e.project_id = p.id AND e.slug = environment_slug);
  IF organization IS NULL THEN RETURN NULL; END IF;
  IF NOT again AND EXISTS (SELECT 1 FROM slack_integrations WHERE organization_id = organization AND deleted_at IS NULL) THEN
    RETURN json_build_object('to', back, 'connected', true);
  END IF;
  DELETE FROM slack_visits WHERE expires_at < now();
  INSERT INTO slack_visits (state_hash, browser_hash, user_id, organization_id, return_to)
  VALUES (encode(sha256(convert_to(state, 'UTF8')), 'hex'), encode(sha256(convert_to(browser, 'UTF8')), 'hex'), person, organization, back);
  RETURN json_build_object('to', asks, 'connected', false);
END $$;

-- Lets an organization's Slack go: its channels are turned off with it.
CREATE FUNCTION remove_slack(organization text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE alert_channels c SET enabled = false, slack_integration_id = NULL FROM projects p WHERE p.id = c.project_id AND p.organization_id = organization AND c.kind = 'slack';
  UPDATE slack_integrations SET deleted_at = now() WHERE organization_id = organization AND deleted_at IS NULL;
  RETURN FOUND;
END $$;

-- Looks for errors that are news since the last look: never seen, back after they were resolved, or no longer to be ignored.
-- The group is then unresolved, so it is told once however often it repeats.
CREATE FUNCTION watch_errors() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  w error_watches;
  this_time timestamptz := now();
BEGIN
  FOR w IN SELECT * FROM error_watches WHERE due_at <= this_time ORDER BY due_at LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
    IF NOT EXISTS (SELECT 1 FROM alert_channels WHERE project_id = w.project_id AND enabled AND 'error_group' = ANY (alert_types)) THEN
      DELETE FROM error_watches WHERE project_id = w.project_id;
      CONTINUE;
    END IF;
    UPDATE error_watches SET checked_at = this_time, due_at = this_time + interval '5 minutes' WHERE project_id = w.project_id;
    WITH seen AS (
      -- A run that ended just before the last look may have been committed after it.
      SELECT r.environment_id, r.task, r.error_fingerprint AS fingerprint, count(*) AS since, max(r.finished_at) AS last
      FROM environments e JOIN runs r ON r.environment_id = e.id AND r.error_fingerprint IS NOT NULL AND r.finished_at > w.checked_at - interval '10 seconds'
      WHERE e.project_id = w.project_id AND EXISTS (SELECT 1 FROM alert_channels_for(e.id, 'error_group'))
      GROUP BY 1, 2, 3
    ), judged AS (
      SELECT s.*, began.at AS first, CASE
          WHEN g.status IS NULL THEN CASE WHEN began.at > w.checked_at - interval '10 seconds' THEN 'new_issue' END
          WHEN g.status = 'resolved' THEN CASE WHEN s.last > g.resolved_at THEN 'regression' END
          WHEN g.status = 'ignored' THEN CASE WHEN g.ignored_until <= this_time
            OR s.since / GREATEST(EXTRACT(epoch FROM this_time - w.checked_at) / 60, 1) > g.ignored_until_rate
            OR g.ignored_until_total IS NOT NULL AND total.count - g.ignored_at_count >= g.ignored_until_total THEN 'unignored' END
        END AS news
      FROM seen s
      LEFT JOIN error_groups g ON g.environment_id = s.environment_id AND g.fingerprint = s.fingerprint AND g.task = s.task
      CROSS JOIN LATERAL (SELECT r.finished_at AS at FROM runs r WHERE r.environment_id = s.environment_id AND r.error_fingerprint = s.fingerprint AND r.task = s.task
        ORDER BY r.finished_at LIMIT 1) began
      LEFT JOIN LATERAL (SELECT count(*) AS count FROM runs r WHERE r.environment_id = s.environment_id AND r.error_fingerprint = s.fingerprint AND r.task = s.task) total
        ON g.ignored_until_total IS NOT NULL
    ), told AS (
      INSERT INTO error_groups AS g (environment_id, task, fingerprint) SELECT environment_id, task, fingerprint FROM judged WHERE news IS NOT NULL
      ON CONFLICT (environment_id, fingerprint, task) DO UPDATE SET status = 'unresolved', resolved_at = NULL, resolved_in_version = NULL, resolved_by = NULL, ignored_at = NULL,
        ignored_until = NULL, ignored_reason = NULL, ignored_by = NULL, ignored_until_rate = NULL, ignored_until_total = NULL, ignored_at_count = NULL, updated_at = this_time
      RETURNING g.environment_id, g.task, g.fingerprint
    )
    INSERT INTO alerts (channel_id, environment_id, type, error)
    SELECT channel, j.environment_id, 'error_group', json_build_object('classification', j.news, 'fingerprint', j.fingerprint, 'task', j.task, 'type', error_name(sample.error),
      'message', error_message(sample.error), 'stackTrace', left(sample.error ->> 'stackTrace', 2000), 'firstSeen', iso(j.first), 'lastSeen', iso(j.last), 'count', total.count)
    FROM told JOIN judged j USING (environment_id, task, fingerprint)
    CROSS JOIN LATERAL (SELECT r.error FROM runs r WHERE r.environment_id = j.environment_id AND r.error_fingerprint = j.fingerprint AND r.task = j.task ORDER BY r.finished_at DESC LIMIT 1) sample
    CROSS JOIN LATERAL (SELECT count(*) AS count FROM runs r WHERE r.environment_id = j.environment_id AND r.error_fingerprint = j.fingerprint AND r.task = j.task) total
    CROSS JOIN LATERAL alert_channels_for(j.environment_id, 'error_group') channel;
  END LOOP;
END $$;

-- Hands out the alerts to send now. One handed out and never told of again is handed out once more, 5 minutes later.
CREATE FUNCTION take_alerts(most integer) RETURNS TABLE (id text) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  FOR a IN
    SELECT al.id, al.type, al.tries, al.created_at, c.id AS channel, c.kind, c.enabled, c.mails_until FROM alerts al JOIN alert_channels c ON c.id = al.channel_id
    WHERE al.due_at <= now() ORDER BY al.due_at, al.id LIMIT most FOR UPDATE OF al SKIP LOCKED
  LOOP
    IF NOT a.enabled THEN
      UPDATE alerts SET state = 'dropped', due_at = NULL, problem = 'channel turned off', ended_at = now() WHERE id = a.id;
      CONTINUE;
    END IF;
    IF a.type = 'run_failure' AND a.kind = 'email' AND a.tries = 0 THEN
      UPDATE alert_channels SET mails_until = GREATEST(mails_until, a.created_at) + interval '2.5 seconds'
      WHERE id = a.channel AND (mails_until IS NULL OR mails_until <= a.created_at + interval '10 seconds');
      IF NOT FOUND THEN
        UPDATE alerts SET state = 'dropped', due_at = NULL, problem = 'too many mails', ended_at = now() WHERE id = a.id;
        CONTINUE;
      END IF;
    END IF;
    UPDATE alerts SET due_at = now() + interval '5 minutes' WHERE id = a.id;
    id := a.id;
    RETURN NEXT;
  END LOOP;
END $$;

-- All there is to say in an alert, or nothing when it was sent or its channel was turned off.
CREATE FUNCTION alert_facts(alert text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'id', a.id, 'type', a.type, 'createdAt', iso(a.created_at), 'channel', json_build_object('kind', c.kind, 'address', c.address),
    'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug, 'branchName', e.branch_name),
    'organization', json_build_object('id', o.id, 'slug', o.slug, 'name', o.title),
    'project', json_build_object('id', p.id, 'ref', p.external_ref, 'slug', p.slug, 'name', p.name),
    'error', a.error, 'raised', a.raised,
    'run', CASE WHEN r.id IS NOT NULL THEN json_build_object('id', r.id, 'task', r.task, 'status', r.status, 'createdAt', iso(r.created_at), 'startedAt', iso(r.started_at),
      'completedAt', iso(r.finished_at), 'isTest', r.is_test, 'idempotencyKey', r.idempotency_key, 'tags', r.tags, 'machine', r.machine, 'error', r.error, 'shownError', shown_error(r.error),
      'version', w.version, 'sdkVersion', w.sdk_version, 'cliVersion', w.cli_version, 'filePath', t.file_path, 'exportName', t.export_name) END,
    'deployment', CASE WHEN d.id IS NOT NULL THEN json_build_object('id', d.id, 'status', d.status, 'version', d.version, 'shortCode', d.short_code, 'endedAt', iso(d.ended_at), 'error', d.error, 'git', d.git,
      'tasks', COALESCE((SELECT json_agg(json_build_object('id', dt.task, 'filePath', dt.file_path, 'exportName', COALESCE(dt.export_name, '@deprecated'), 'triggerSource', dt.trigger_source) ORDER BY dt.task)
        FROM worker_tasks dt WHERE dt.worker_id = d.worker_id), '[]')) END)
  FROM alerts a JOIN alert_channels c ON c.id = a.channel_id AND c.enabled
  JOIN environments e ON e.id = a.environment_id JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = p.organization_id
  LEFT JOIN runs r ON r.id = a.run_id LEFT JOIN workers w ON w.id = r.worker_id LEFT JOIN worker_tasks t ON t.worker_id = r.worker_id AND t.task = r.task
  LEFT JOIN deployments d ON d.id = a.deployment_id
  WHERE a.id = alert AND a.state = 'pending'
$$;
