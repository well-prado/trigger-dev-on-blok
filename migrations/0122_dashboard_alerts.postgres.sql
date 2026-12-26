-- The screens of the alerts on numbers, states and queries: what they read, and what a person changes there.

CREATE OR REPLACE FUNCTION alert_type_name(type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE type WHEN 'run_failure' THEN 'TASK_RUN' WHEN 'attempt_failure' THEN 'TASK_RUN_ATTEMPT' ELSE upper(type) END $$;

-- The channels of a project that alerts may name. `connected` is false for one in a Slack workspace that is gone.
CREATE FUNCTION notifier_channels(project text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name, 'type', upper(c.kind), 'enabled', c.enabled, 'connected', c.kind <> 'slack' OR c.slack_integration_id IS NOT NULL,
    'environmentTypes', c.environment_types) ORDER BY c.created_at DESC, c.id DESC), '[]')
  FROM alert_channels c WHERE c.project_id = project
$$;
-- Whether channels still tell of runs and deployments by themselves, and whether an alert could do it for one of them.
CREATE FUNCTION old_alerts(project text) RETURNS TABLE (told boolean, movable boolean) LANGUAGE sql STABLE AS $$
  SELECT COALESCE(bool_or(c.alert_types && ARRAY['run_failure', 'attempt_failure', 'deployment_failure', 'deployment_success']), false), COALESCE(bool_or('run_failure' = ANY (c.alert_types)), false) FROM alert_channels c WHERE c.project_id = project
$$;
CREATE FUNCTION alert_event_times(alert text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('latest', iso(max(v.at)), 'raised', iso(max(v.at) FILTER (WHERE v.type = 'raised')), 'recovered', iso(max(v.at) FILTER (WHERE v.type = 'recovered'))) FROM monitoring_alert_events v WHERE v.alert_id = alert
$$;

-- The alerts of an environment no group speaks for, at most 501, with what happened to each since a time: the last event of
-- every kind in each two hours, and the last one before.
CREATE FUNCTION monitoring_alerts_listed(environment text, since timestamptz) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('environmentType', e.type, 'channels', notifier_channels(e.project_id), 'hasLegacyAlerts', o.told, 'hasMigratableLegacyAlerts', o.movable, 'alerts',
    (SELECT COALESCE(json_agg(json_build_object('alert', monitoring_alert_shown(a), 'times', alert_event_times(a.id), 'events', (
        SELECT COALESCE(json_agg(json_build_object('type', w.type, 'at', iso(w.at))), '[]') FROM (
          (SELECT DISTINCT ON (date_bin('2 hours', v.at, since), v.type) v.type, v.at FROM monitoring_alert_events v WHERE v.alert_id = a.id AND v.at >= since ORDER BY date_bin('2 hours', v.at, since), v.type, v.at DESC)
          UNION ALL (SELECT v.type, v.at FROM monitoring_alert_events v WHERE v.alert_id = a.id AND v.at < since ORDER BY v.at DESC LIMIT 1)) w)) ORDER BY a.attention DESC, a.created_at DESC), '[]')
      FROM (SELECT m.* FROM monitoring_alerts m WHERE m.environment_id = e.id AND m.group_id IS NULL ORDER BY m.attention DESC, m.created_at DESC LIMIT 501) a))
  FROM environments e, old_alerts(e.project_id) o WHERE e.id = environment
$$;

-- What happened to some alerts in a time, by id: the newest 50, all of it up to 1,001 from the oldest, and the last event before.
CREATE FUNCTION alert_history(ids json, since timestamptz, until timestamptz) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_object_agg(i.id, json_build_object('times', alert_event_times(i.id),
    'shown', (SELECT COALESCE(json_agg(monitoring_event_shown(CAST(ROW(v.*) AS monitoring_alert_events)) ORDER BY v.at DESC), '[]') FROM (
      SELECT x.* FROM monitoring_alert_events x WHERE x.alert_id = i.id AND x.at < until + interval '1 millisecond' ORDER BY x.at DESC LIMIT 50) v WHERE v.at >= since),
    'all', (SELECT COALESCE(json_agg(monitoring_event_shown(CAST(ROW(v.*) AS monitoring_alert_events)) ORDER BY v.at), '[]') FROM (
      SELECT x.* FROM monitoring_alert_events x WHERE x.alert_id = i.id AND x.at >= since AND x.at < until + interval '1 millisecond' ORDER BY x.at DESC LIMIT 1001) v),
    'seed', (SELECT monitoring_event_shown(x) FROM monitoring_alert_events x WHERE x.alert_id = i.id AND x.at < since ORDER BY x.at DESC LIMIT 1)))
  FROM json_array_elements_text(ids) i (id)
$$;

CREATE FUNCTION member_label(organization text, person text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(d.name, ''), u.email) FROM organization_members m JOIN blok_auth_users u ON u.id = m.user_id LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE m.organization_id = organization AND m.user_id = person
$$;
-- An alert as its page needs it, with the alerts of a group and the group that speaks for it.
CREATE FUNCTION monitoring_alert_opened(environment text, alert text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('alert', monitoring_alert_shown(a), 'environment', json_build_object('id', e.id, 'slug', e.slug, 'projectId', p.id, 'projectRef', p.external_ref, 'organizationId', p.organization_id),
    'environmentType', e.type, 'channels', notifier_channels(p.id), 'hasLegacyAlerts', o.told, 'hasMigratableLegacyAlerts', o.movable,
    'members', (SELECT COALESCE(json_agg(monitoring_alert_shown(m) ORDER BY i.n), '[]') FROM jsonb_array_elements_text(a.condition -> 'memberAlertIds') WITH ORDINALITY i (id, n) JOIN monitoring_alerts m ON m.id = i.id AND m.environment_id = e.id),
    'memberOf', (SELECT json_build_object('id', g.id, 'name', g.shown_name) FROM monitoring_alerts g WHERE g.id = a.group_id),
    'facts', json_build_object('events', (SELECT COALESCE(json_agg(monitoring_event_shown(CAST(ROW(v.*) AS monitoring_alert_events)) ORDER BY v.at DESC), '[]') FROM (SELECT x.* FROM monitoring_alert_events x WHERE x.alert_id = a.id ORDER BY x.at DESC LIMIT 50) v),
      'firstEventAt', (SELECT iso(min(x.at)) FROM monitoring_alert_events x WHERE x.alert_id = a.id), 'raisedCount', (SELECT count(*) FROM monitoring_alert_events x WHERE x.alert_id = a.id AND x.type = 'raised'),
      'resolvedByLabel', member_label(p.organization_id, a.resolved_by), 'stoppedByLabel', member_label(p.organization_id, a.stopped_by),
      'queueId', (SELECT q.id FROM queues q WHERE q.environment_id = e.id AND q.name = a.params #>> '{scope,queue}')))
  FROM monitoring_alerts a JOIN environments e ON e.id = a.environment_id JOIN projects p ON p.id = e.project_id, old_alerts(p.id) o WHERE a.id = alert AND e.id = environment
$$;

-- The channels an alert of the environment can tell now.
CREATE FUNCTION usable_channels(environment text) RETURNS SETOF alert_channels LANGUAGE sql STABLE AS $$
  SELECT c.* FROM alert_channels c JOIN environments e ON e.id = environment AND c.project_id = e.project_id AND e.type = ANY (c.environment_types) WHERE c.enabled AND (c.kind <> 'slack' OR c.slack_integration_id IS NOT NULL)
$$;

-- Makes what dashboard/draft-alert@1 wrote and answers as the panel of a new alert expects.
CREATE FUNCTION make_alert(environment text, person text, drafted json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  made answer := create_monitoring_alert(environment, person, drafted);
  a json := CAST(made.body AS json) -> 'alert';
  of_group boolean := json_typeof(drafted -> 'group') = 'object';
BEGIN
  IF made.status <> 200 THEN
    IF of_group THEN made.status := 400; END IF;
    RETURN made;
  END IF;
  RETURN as_json(200, CASE WHEN of_group THEN json_build_object('ok', true, 'alertId', a -> 'id', 'path', environment_path(environment) || '/alerts/' || (a ->> 'id'), 'memberAlertIds', a #> '{condition,memberAlertIds}')
    ELSE json_build_object('ok', true, 'alertId', a -> 'id', 'alertName', a -> 'name') END);
END $$;

-- The channels a person chose, said as `channel:<id>` with commas between, or what is wrong with them.
CREATE FUNCTION chosen_channels(environment text, said text, OUT notifiers json, OUT problem text) LANGUAGE sql STABLE AS $$
  WITH k AS (SELECT key, min(n) AS n FROM regexp_split_to_table(said, ',') WITH ORDINALITY k (key, n) WHERE key <> '' GROUP BY key)
  SELECT json_agg(json_build_object('type', 'channel', 'channelId', substr(key, 9)) ORDER BY n),
    CASE WHEN bool_or(key !~ '^(channel|chat):') THEN 'Invalid notifier' WHEN bool_or(key LIKE 'chat:%') THEN 'Chat notifiers are not supported'
      WHEN bool_or(substr(key, 9) NOT IN (SELECT c.id FROM usable_channels(environment) c)) THEN 'Channel is not available' WHEN count(*) = 0 THEN 'At least one channel is required' END
  FROM k
$$;

-- Gives a group its alerts back that are free, and says what is wrong when they are too few. The group is locked.
CREATE FUNCTION regroup(a monitoring_alerts) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  asked text[] := ARRAY(SELECT jsonb_array_elements_text(a.condition -> 'memberAlertIds'));
  found_ids text[];
BEGIN
  PERFORM 1 FROM monitoring_alerts m WHERE m.id = ANY (asked) ORDER BY m.id FOR UPDATE;
  found_ids := ARRAY(SELECT i.id FROM unnest(asked) WITH ORDINALITY i (id, n) JOIN monitoring_alerts m ON m.id = i.id AND m.environment_id = a.environment_id AND m.capability_key <> 'alerts.group'
    AND (m.group_id = a.id OR (m.group_id IS NULL AND m.lifecycle = 'active')) ORDER BY i.n);
  IF cardinality(found_ids) < 2 THEN RETURN format('Only %s of %s alerts can be regrouped; ungroup and create the group again', cardinality(found_ids), cardinality(asked)); END IF;
  UPDATE monitoring_alerts SET group_id = a.id, updated_at = now() WHERE id = ANY (found_ids) AND group_id IS NULL;
  UPDATE monitoring_alerts SET condition = condition || jsonb_build_object('memberAlertIds', found_ids) WHERE id = a.id;
  RETURN NULL;
END $$;

-- Takes an alert out of the group that speaks for it; a group of one is none.
CREATE FUNCTION leave_group(a monitoring_alerts) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  others text[];
BEGIN
  UPDATE monitoring_alerts SET group_id = NULL, updated_at = now() WHERE id = a.id;
  others := ARRAY(SELECT m.id FROM monitoring_alerts g, jsonb_array_elements_text(g.condition -> 'memberAlertIds') WITH ORDINALITY i (id, n) JOIN monitoring_alerts m ON m.id = i.id WHERE g.id = a.group_id AND m.group_id = g.id ORDER BY i.n);
  IF cardinality(others) < 2 THEN DELETE FROM monitoring_alerts WHERE id = a.group_id;
  ELSE UPDATE monitoring_alerts SET condition = condition || jsonb_build_object('memberAlertIds', others), updated_at = now() WHERE id = a.group_id; END IF;
END $$;

-- What a person does to an alert on its page or in the list. `said` has the intent, and for `edit` and `activate` what changes: a
-- field that is not there stays, and an `expiresAt` of "none" ends never. Status 200, or the refusal's with why.
CREATE FUNCTION change_monitoring_alert(environment text, person text, alert text, said json, OUT status integer, OUT problem text) LANGUAGE plpgsql AS $$
DECLARE
  a monitoring_alerts;
  intent text := said ->> 'intent';
  state text;
  ends timestamptz;
  told json;
BEGIN
  -- The group first, as whoever stops or makes one does.
  PERFORM 1 FROM monitoring_alerts g WHERE g.id = (SELECT m.group_id FROM monitoring_alerts m WHERE m.id = alert) FOR UPDATE;
  SELECT m.* INTO a FROM monitoring_alerts m WHERE m.id = alert AND m.environment_id = environment FOR UPDATE;
  IF a.id IS NULL THEN status := 404; problem := 'Alert not found'; RETURN; END IF;
  status := 400;
  state := CASE WHEN a.attention = 'needs_attention' THEN 'needs_attention' WHEN a.lifecycle = 'active' THEN 'active' ELSE 'inactive' END;
  IF (CASE intent WHEN 'resolve' THEN state <> 'needs_attention' WHEN 'stop' THEN state <> 'active' WHEN 'ungroup' THEN a.capability_key <> 'alerts.group' WHEN 'edit' THEN false ELSE state <> 'inactive' END) THEN
    problem := format('Cannot %s this alert in its current state', intent);
    RETURN;
  END IF;
  IF intent IN ('resolve', 'stop') THEN PERFORM act_on_monitoring_alert((SELECT project_id FROM environments WHERE id = environment), person, a.id, intent);
  ELSIF intent IN ('ungroup', 'delete') THEN
    IF a.group_id IS NOT NULL THEN PERFORM leave_group(a); END IF;
    DELETE FROM monitoring_alerts WHERE id = a.id;
  ELSE
    IF said ->> 'expiresAt' <> 'none' THEN
      BEGIN
        ends := CASE WHEN said ->> 'expiresAt' ~ '^\d{4}-' THEN CAST(said ->> 'expiresAt' AS timestamptz) ELSE '-infinity' END;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN ends := '-infinity';
      END;
    END IF;
    IF intent = 'activate' AND said ->> 'expiresAt' IS NULL THEN ends := a.expires_at; END IF;
    IF ends <= now() THEN problem := 'Pick an expiry in the future'; RETURN; END IF;
    IF said ->> 'notifierIds' IS NOT NULL OR intent = 'activate' THEN
      SELECT c.notifiers, c.problem INTO told, problem FROM chosen_channels(environment, COALESCE(said ->> 'notifierIds', (SELECT string_agg('channel:' || (n ->> 'channelId'), ',') FROM json_array_elements(a.notifiers) n), '')) c;
      IF problem IS NOT NULL THEN RETURN; END IF;
    END IF;
    IF intent = 'activate' AND a.capability_key = 'alerts.group' THEN
      problem := regroup(a);
      IF problem IS NOT NULL THEN RETURN; END IF;
    END IF;
    UPDATE monitoring_alerts m SET name = COALESCE(said ->> 'name', m.name), shown_name = COALESCE(said ->> 'name', m.shown_name), notifiers = COALESCE(told, m.notifiers), updated_at = now(),
      expires_at = CASE WHEN said ->> 'expiresAt' IS NULL THEN m.expires_at ELSE ends END,
      condition = CASE WHEN m.capability_key = 'alerts.group' AND said ->> 'compositeMode' IS NOT NULL THEN m.condition || jsonb_build_object('compositeMode', said ->> 'compositeMode') ELSE m.condition END
    WHERE m.id = a.id;
    -- An alert that goes on starts anew: what came before now does not raise it.
    IF intent = 'activate' THEN
      UPDATE monitoring_alerts m SET lifecycle = 'active', attention = 'clear', observed_condition = 'unknown', pending_met_since = NULL, evaluator_state = json_build_object('checkpoint', iso(now()), 'activatedFloor', iso(now())),
        lease = NULL, leased_until = NULL, next_evaluation_at = NULL, resolved_at = NULL, resolved_by = NULL, stopped_at = NULL, stopped_by = NULL WHERE m.id = a.id;
    END IF;
  END IF;
  status := 200;
END $$;

-- What the list asks for: with ClickHouse of an alert, without it of a channel, which is all it lists then. No row when there is none
-- like that, or nothing like it is done to it.
CREATE FUNCTION change_listed_alert(environment text, person text, said json, store text) RETURNS TABLE (toast text, problem text) LANGUAGE plpgsql AS $$
DECLARE
  action text := said ->> 'action';
  done record;
BEGIN
  IF store IS DISTINCT FROM 'clickhouse' THEN
    IF action IN ('delete', 'enable', 'disable') THEN RETURN QUERY SELECT c.said, CAST(NULL AS text) FROM change_alert_channel(environment, change_listed_alert.said ->> 'id', action) c; END IF;
    RETURN;
  END IF;
  IF action IN ('enable', 'disable') THEN RETURN; END IF;
  IF action = 'rename' AND trim(COALESCE(said ->> 'name', '')) = '' THEN RETURN QUERY SELECT CAST(NULL AS text), 'Give the alert a name'; RETURN; END IF;
  SELECT * INTO done FROM change_monitoring_alert(environment, person, said ->> 'id', json_build_object('intent', CASE action WHEN 'rename' THEN 'edit' ELSE action END, 'name', trim(said ->> 'name')));
  IF done.status = 404 THEN RETURN; END IF;
  RETURN QUERY SELECT CASE WHEN done.problem IS NULL THEN CASE action WHEN 'resolve' THEN 'Alert resolved' WHEN 'stop' THEN 'Alert stopped' WHEN 'delete' THEN 'Alert deleted' WHEN 'ungroup' THEN 'Group removed' END END, done.problem;
END $$;

-- A channel as the lists show it. `secret` is the opened one of a webhook.
CREATE FUNCTION alert_channel_shown(c alert_channels, secret text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', c.id, 'friendlyId', c.id, 'name', c.name, 'type', upper(c.kind), 'projectId', c.project_id, 'enabled', c.enabled, 'deduplicationKey', COALESCE(c.own_key, c.id),
    'userProvidedDeduplicationKey', c.own_key IS NOT NULL, 'integrationId', c.slack_integration_id, 'environmentTypes', c.environment_types, 'createdAt', iso(c.created_at), 'updatedAt', iso(c.created_at),
    'alertTypes', ARRAY(SELECT alert_type_name(t) FROM unnest(c.alert_types) t), 'canWrite', true, 'canDelete', true,
    'properties', CASE c.kind WHEN 'email' THEN json_build_object('type', 'EMAIL', 'email', c.address) WHEN 'slack' THEN json_build_object('type', 'SLACK', 'channelId', c.address, 'channelName', c.slack_channel_name)
      ELSE json_build_object('type', 'WEBHOOK', 'url', c.address, 'secret', secret) END)
$$;
-- Every channel of a project, for the window that manages them.
CREATE FUNCTION project_channels_shown(project text, opened jsonb, slack jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('alertChannels', COALESCE(json_agg(alert_channel_shown(c, opened ->> c.id) ORDER BY c.created_at DESC, c.id DESC), '[]'), 'limits', json_build_object('used', count(*), 'limit', 100000000),
    'canWrite', true, 'canDelete', true, 'form', json_build_object('slack', slack_shown(slack), 'emailAlertsEnabled', true),
    'hasLegacyAlerts', (SELECT o.told FROM old_alerts(project) o), 'hasMigratableLegacyAlerts', (SELECT o.movable FROM old_alerts(project) o))
  FROM alert_channels c WHERE c.project_id = project
$$;
-- Turns a channel of the project on or off, takes it away, or changes where it goes: never its kind nor what its webhook is signed with.
-- For an `update`, `form` is what alerts/read-form@1 read and `safe` what alerts/read-channel@1 thinks of the address. No row when there is none like that.
CREATE FUNCTION change_channel(environment text, said json, form json, safe json) RETURNS TABLE (toast text, leads text, problem json) LANGUAGE plpgsql AS $$
DECLARE
  c alert_channels;
  page text := environment_path(environment) || '/alerts';
  back text := CASE WHEN starts_with(said ->> 'redirectTo', page) AND substr(said ->> 'redirectTo', length(page) + 1, 1) IN ('', '/', '?') THEN said ->> 'redirectTo' ELSE page || '/channels' END;
  stages text[] := asked_list(CAST(said AS jsonb), 'environmentTypes');
  wrong text;
BEGIN
  SELECT a.* INTO c FROM alert_channels a JOIN environments e ON e.id = environment AND e.project_id = a.project_id WHERE a.id = said ->> 'id' FOR UPDATE OF a;
  IF c.id IS NULL THEN RETURN; END IF;
  IF said ->> 'action' <> 'update' THEN
    RETURN QUERY SELECT regexp_replace(d.said, 'alert$', 'channel'), back, CAST(NULL AS json) FROM change_alert_channel(environment, c.id, change_channel.said ->> 'action') d;
    RETURN;
  END IF;
  wrong := CASE WHEN stages IS NULL THEN 'Select at least one environment' WHEN c.kind <> form ->> 'channel' THEN 'Changing the channel type is not supported' WHEN safe ->> 'wrong' IS NOT NULL THEN safe ->> 'wrong'
    WHEN form #>> '{channelData,integrationId}' <> '' AND NOT EXISTS (SELECT 1 FROM slack_integrations i JOIN projects p ON p.id = c.project_id AND p.organization_id = i.organization_id WHERE i.id = form #>> '{channelData,integrationId}' AND i.deleted_at IS NULL) THEN 'Slack integration not found' END;
  IF form ->> 'wrong' IS NOT NULL THEN RETURN QUERY SELECT NULL, NULL, json_build_object('message', form -> 'wrong', 'fields', json_build_object('channelValue', json_build_array(form -> 'wrong'))); RETURN; END IF;
  IF wrong IS NOT NULL THEN RETURN QUERY SELECT NULL, NULL, json_build_object('message', wrong); RETURN; END IF;
  UPDATE alert_channels a SET name = form ->> 'name', address = safe ->> 'address', slack_channel_name = form #>> '{channelData,channelName}',
    slack_integration_id = COALESCE(NULLIF(form #>> '{channelData,integrationId}', ''), a.slack_integration_id), environment_types = stages WHERE a.id = c.id;
  RETURN QUERY SELECT format('Updated %s channel', form ->> 'name'), back, CAST(NULL AS json);
END $$;

-- The environments an alert can take over in for a channel that told of all of a kind: not the one that only holds branches.
CREATE FUNCTION movable_environments(project text, person text) RETURNS TABLE (id text, type text, slug text, branch text, created_at timestamptz) LANGUAGE sql STABLE AS $$
  SELECT e.id, e.type, e.slug, e.branch_name, e.created_at FROM environments e WHERE e.project_id = project AND e.archived_at IS NULL AND CASE e.type WHEN 'PREVIEW' THEN e.parent_id IS NOT NULL WHEN 'DEVELOPMENT' THEN e.parent_id IS NULL AND is_of_person(e.id, person) ELSE true END
$$;
CREATE FUNCTION is_task_of(environment text, task text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM worker_tasks t JOIN workers w ON w.id = t.worker_id WHERE w.environment_id = environment AND t.task = is_task_of.task)
$$;
-- What the page of the channels that still tell by themselves shows. Null when none does.
CREATE FUNCTION old_alerts_shown(project text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH c AS (
    SELECT c.*, ARRAY(SELECT alert_type_name(t) FROM unnest(c.alert_types) t WHERE t <> 'error_group') AS old FROM alert_channels c WHERE c.project_id = project
  )
  SELECT json_build_object('canWrite', true, 'canDelete', true,
    'legacyChannels', json_agg(json_build_object('id', c.id, 'name', c.name, 'channelKind', initcap(c.kind), 'enabled', c.enabled, 'alertTypes', c.old, 'canWrite', true, 'canDelete', true,
      'alertTypeLabels', ARRAY(SELECT CASE t WHEN 'TASK_RUN' THEN 'Task run failure' WHEN 'TASK_RUN_ATTEMPT' THEN 'Task attempt failure' WHEN 'DEPLOYMENT_FAILURE' THEN 'Deployment failure' ELSE 'Deployment success' END FROM unnest(c.old) t),
      'environmentNames', ARRAY(SELECT lower(t) FROM unnest(c.environment_types) t)) ORDER BY c.created_at DESC, c.id DESC),
    'replaceEnvironments', json_object_agg(c.id, (SELECT COALESCE(json_agg(json_build_object('id', e.id, 'type', e.type, 'slug', e.slug, 'branchName', e.branch) ORDER BY e.created_at), '[]') FROM movable_environments(project, person) e WHERE e.type = ANY (c.environment_types))))
  FROM c WHERE cardinality(c.old) > 0 HAVING count(*) > 0
$$;

-- Lets alerts on failed runs tell what a channel told by itself, one in each chosen environment, or says why not. All or nothing.
CREATE FUNCTION replace_old_alert(project text, person text, said json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  c alert_channels;
  e record;
  one json;
  wrong text;
  told text[] := ARRAY(SELECT DISTINCT i FROM regexp_split_to_table(COALESCE(said ->> 'notifierChannelIds', ''), ',') i WHERE i <> '');
  asked text[] := ARRAY(SELECT DISTINCT i FROM regexp_split_to_table(said ->> 'environmentIds', ',') i WHERE i <> '');
  task text := CASE WHEN said ->> 'scopeType' = 'task' THEN said ->> 'scopeValue' END;
  most numeric := trim_scale(COALESCE(CAST(said ->> 'value' AS numeric), 0));
  covered integer := 0;
  picked integer := 0;
  made integer := 0;
BEGIN
  SELECT a.* INTO c FROM alert_channels a WHERE a.project_id = project AND a.id = said ->> 'channelId' FOR UPDATE;
  SELECT count(*), count(*) FILTER (WHERE v.id = ANY (asked)) INTO covered, picked FROM movable_environments(project, person) v WHERE v.type = ANY (c.environment_types);
  wrong := CASE WHEN said ->> 'scopeType' = 'task' AND COALESCE(task, '') = '' THEN 'Pick a task' WHEN cardinality(told) = 0 THEN 'At least one channel is required'
    WHEN (SELECT count(*) FROM alert_channels n WHERE n.project_id = project AND n.id = ANY (told) AND n.enabled AND (n.kind <> 'slack' OR n.slack_integration_id IS NOT NULL)) < cardinality(told) THEN 'One or more selected notifiers were not found'
    WHEN said ->> 'alertType' <> 'TASK_RUN' THEN 'This alert type can''t be replaced yet' WHEN c.id IS NULL THEN 'Alert channel not found' END;
  IF wrong IS NOT NULL THEN RETURN as_json(400, json_build_object('error', wrong)); END IF;
  IF NOT 'run_failure' = ANY (c.alert_types) THEN RETURN as_json(409, json_build_object('error', 'Already replaced')); END IF;
  wrong := CASE WHEN NOT c.enabled THEN 'Enable the channel before replacing it' WHEN covered = 0 THEN 'No environments to create alerts in' WHEN cardinality(asked) = 0 THEN 'Pick at least one environment'
    WHEN picked < cardinality(asked) THEN 'Unknown environment' END;
  IF wrong IS NULL THEN
    SELECT format('A selected notifier channel isn''t available in %s', v.slug) INTO wrong FROM movable_environments(project, person) v
    WHERE v.id = ANY (asked) AND EXISTS (SELECT 1 FROM unnest(told) t WHERE t NOT IN (SELECT u.id FROM usable_channels(v.id) u)) AND (task IS NULL OR is_task_of(v.id, task)) ORDER BY v.created_at LIMIT 1;
  END IF;
  IF wrong IS NOT NULL THEN RETURN as_json(400, json_build_object('error', wrong)); END IF;
  FOR e IN SELECT v.id FROM movable_environments(project, person) v WHERE v.id = ANY (asked) AND (task IS NULL OR is_task_of(v.id, task)) ORDER BY v.created_at LOOP
    one := json_build_object('capabilityKey', 'runs.failed', 'expiresAt', said -> 'expiresAt', 'notifiers', (SELECT json_agg(json_build_object('type', 'channel', 'channelId', t)) FROM unnest(told) t),
      'params', json_build_object('environmentId', e.id, 'scope', CASE WHEN task IS NULL THEN json_build_object('type', 'all') ELSE json_build_object('type', 'task', 'taskIdentifier', task) END),
      'name', format('Failed runs above %s on %s', most, COALESCE(task, 'all runs')), 'shownName', format('Failed runs above %s on %s', most, COALESCE(task, 'all runs')));
    PERFORM add_monitoring_alert(e.id, person, one, jsonb_build_object('kind', 'threshold', 'operator', '>', 'value', most, 'windowSec', COALESCE(CAST(said ->> 'windowMinutes' AS integer) * 60, 600)));
    made := made + 1;
  END LOOP;
  IF made = 0 THEN RETURN as_json(400, json_build_object('error', 'Scope not found in the selected environments')); END IF;
  UPDATE alert_channels SET alert_types = array_remove(alert_types, 'run_failure') WHERE id = c.id;
  RETURN as_json(200, json_build_object('count', made, 'message', format('Created %s %s', made, CASE made WHEN 1 THEN 'alert' ELSE 'alerts' END) || CASE WHEN picked > made THEN format(' (skipped %s: scope not found)', picked - made) ELSE '' END,
    'legacyRemaining', (SELECT o.told FROM old_alerts(project) o)));
END $$;

-- What the page of the channels that tell by themselves asks for, answered as its form or its panel reads it.
CREATE FUNCTION change_old_alert(environment text, person text, said json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  project text := (SELECT project_id FROM environments WHERE id = environment);
  page text := environment_path(environment) || '/alerts';
  c alert_channels;
  type text := said ->> 'alertType';
BEGIN
  IF said ->> 'intent' = 'replace' THEN
    IF COALESCE(said ->> 'environmentIds', '') = '' OR CAST(said ->> 'expiresAt' AS timestamptz) <= now() THEN RETURN as_json(400, json_build_object('error', 'Invalid request')); END IF;
    RETURN replace_old_alert(project, person, said);
  END IF;
  SELECT a.* INTO c FROM alert_channels a WHERE a.project_id = project AND a.id = said ->> 'channelId' FOR UPDATE;
  IF type NOT IN ('TASK_RUN', 'TASK_RUN_ATTEMPT', 'DEPLOYMENT_FAILURE', 'DEPLOYMENT_SUCCESS') OR c.id IS NULL THEN
    RETURN as_json(200, json_build_object('toast', json_build_object('type', 'error', 'message', CASE WHEN c.id IS NULL THEN 'Alert channel not found' ELSE 'Not a legacy alert type' END), 'redirectTo', page || '/legacy'));
  END IF;
  UPDATE alert_channels a SET alert_types = ARRAY(SELECT t FROM unnest(a.alert_types) t WHERE alert_type_name(t) <> type) WHERE a.id = c.id;
  RETURN as_json(200, json_build_object('toast', json_build_object('type', 'success', 'message', 'Legacy alert deleted'), 'redirectTo', page || CASE WHEN (SELECT o.told FROM old_alerts(project) o) THEN '/legacy' ELSE '' END));
END $$;

-- The errors an alert can watch, the most frequent first, or the one with this id.
CREATE FUNCTION watchable_errors(environment text, wanted text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('groups', COALESCE(json_agg(json_build_object('fingerprint', g -> 'fingerprint', 'taskIdentifier', g -> 'taskIdentifier', 'label', CASE WHEN length(l.label) > 80 THEN left(l.label, 79) || '…' ELSE l.label END) ORDER BY n), '[]'))
  FROM json_array_elements(CASE WHEN wanted <> '' THEN (SELECT json_agg(d) FROM error_group_details(environment, wanted) d WHERE d IS NOT NULL)
    ELSE error_groups_page(environment, json_build_object('page[size]', '50', 'filter[status]', 'unresolved', 'filter[from]', iso(now() - interval '7 days'), 'filter[to]', iso(now()))) -> 'data' END) WITH ORDINALITY t (g, n),
    LATERAL (SELECT trim(regexp_replace(format('%s · %s: %s', g ->> 'taskIdentifier', g ->> 'errorType', g ->> 'errorMessage'), '\s+', ' ', 'g')) AS label) l
$$;
