-- Alerts on a number, a state, a silence or a query, asked again and again. What is met and when it is told is decided by
-- monitoring-alerts/evaluate@1; here is what is kept, who asks which next, and what each step writes, all or nothing.
CREATE TABLE monitoring_alerts (
  id text PRIMARY KEY CHECK (starts_with(id, 'alert_')),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  capability_key text NOT NULL,
  params json NOT NULL,
  condition jsonb NOT NULL,
  query text,
  expires_at timestamptz,
  lifecycle text NOT NULL DEFAULT 'active' CHECK (lifecycle IN ('active', 'completed', 'expired', 'stopped')),
  attention text NOT NULL DEFAULT 'clear' CHECK (attention IN ('clear', 'needs_attention')),
  observed_condition text NOT NULL DEFAULT 'unknown' CHECK (observed_condition IN ('unknown', 'met', 'not_met')),
  observed_condition_changed_at timestamptz,
  pending_met_since timestamptz,
  -- What its next evaluation has to know of the last.
  evaluator_state json,
  -- Who evaluates it now. Whoever comes back with another lease is too late and changes nothing.
  lease text,
  leased_until timestamptz,
  last_evaluated_at timestamptz,
  -- Null when it never was.
  next_evaluation_at timestamptz,
  notifiers json NOT NULL,
  name text,
  -- What a list calls it when it has no name.
  shown_name text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text,
  stopped_at timestamptz,
  stopped_by text,
  last_occurrence_at timestamptz,
  occurrences_since_raise integer NOT NULL DEFAULT 0,
  occurrences_total bigint NOT NULL DEFAULT 0,
  -- The alert that speaks for it.
  group_id text REFERENCES monitoring_alerts (id) ON DELETE SET NULL
);
CREATE INDEX monitoring_alerts_environment ON monitoring_alerts (environment_id, attention DESC, created_at DESC);
CREATE INDEX monitoring_alerts_due ON monitoring_alerts (COALESCE(next_evaluation_at, '-infinity')) WHERE lifecycle = 'active';
CREATE INDEX monitoring_alerts_ending ON monitoring_alerts (expires_at) WHERE lifecycle = 'active' AND expires_at IS NOT NULL;
CREATE INDEX monitoring_alerts_group ON monitoring_alerts (group_id) WHERE group_id IS NOT NULL;

CREATE TABLE monitoring_alert_events (
  id text PRIMARY KEY DEFAULT 'aevt_' || substr(replace(CAST(gen_random_uuid() AS text), '-', ''), 1, 21),
  alert_id text NOT NULL REFERENCES monitoring_alerts (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('raised', 'recovered', 'resolved', 'expired', 'stopped')),
  at timestamptz NOT NULL,
  facts json NOT NULL DEFAULT '{}',
  actor_id text,
  source_event_id text
);
CREATE INDEX monitoring_alert_events_alert ON monitoring_alert_events (alert_id, at DESC);

-- The rows an alert was told of, for as long as they could be read again.
CREATE TABLE monitoring_alert_seen (
  alert_id text NOT NULL REFERENCES monitoring_alerts (id) ON DELETE CASCADE,
  source_event_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (alert_id, source_event_id)
);
CREATE INDEX monitoring_alert_seen_old ON monitoring_alert_seen (expires_at);

CREATE FUNCTION monitoring_alert_shown(a monitoring_alerts) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', a.id, 'organizationId', e.organization_id, 'projectId', e.project_id, 'environmentId', e.id, 'capabilityKey', a.capability_key, 'params', a.params, 'condition', a.condition,
    'query', a.query, 'expiresAt', iso(a.expires_at), 'lifecycle', a.lifecycle, 'attention', a.attention, 'observedCondition', a.observed_condition,
    'observedConditionChangedAt', iso(a.observed_condition_changed_at), 'pendingMetSince', iso(a.pending_met_since), 'evaluatorState', a.evaluator_state,
    'evaluationLeaseId', a.lease, 'evaluationLeaseUntil', iso(a.leased_until), 'lastEvaluatedAt', iso(a.last_evaluated_at), 'nextEvaluationAt', iso(a.next_evaluation_at),
    'notifiers', a.notifiers, 'name', a.name, 'createdBy', a.created_by, 'createdAt', iso(a.created_at), 'updatedAt', iso(a.updated_at), 'resolvedAt', iso(a.resolved_at), 'resolvedBy', a.resolved_by,
    'stoppedAt', iso(a.stopped_at), 'stoppedBy', a.stopped_by, 'lastOccurrenceAt', iso(a.last_occurrence_at),
    'occurrencesSinceRaise', a.occurrences_since_raise, 'occurrencesTotal', a.occurrences_total, 'groupId', a.group_id)
  FROM environments e WHERE e.id = a.environment_id
$$;
CREATE FUNCTION monitoring_event_shown(v monitoring_alert_events) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', v.id, 'alertId', v.alert_id, 'type', v.type, 'at', iso(v.at), 'facts', v.facts, 'actorId', v.actor_id, 'sourceEventId', v.source_event_id)
$$;

-- The stage of a project a person names, or a branch of the preview one. Nothing when there is none for them.
CREATE FUNCTION alerted_environment(project text, person text, stage text, branch text) RETURNS environments LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN (SELECT e FROM environments e JOIN organization_members m ON m.organization_id = e.organization_id AND m.user_id = person
  WHERE e.project_id = project AND e.archived_at IS NULL AND (e.member_id IS NULL OR e.member_id = m.id)
    AND e.type = CASE stage WHEN 'dev' THEN 'DEVELOPMENT' WHEN 'staging' THEN 'STAGING' WHEN 'prod' THEN 'PRODUCTION' WHEN 'preview' THEN 'PREVIEW' END
    AND e.branch_name IS NOT DISTINCT FROM CASE stage WHEN 'preview' THEN git_branch(branch) END);
END $$;

CREATE FUNCTION add_monitoring_alert(environment text, person text, said json, condition jsonb) RETURNS monitoring_alerts LANGUAGE sql AS $$
  INSERT INTO monitoring_alerts (id, environment_id, capability_key, params, condition, query, expires_at, notifiers, name, shown_name, created_by)
  VALUES ('alert_' || substr(replace(CAST(gen_random_uuid() AS text), '-', ''), 1, 21), environment, said ->> 'capabilityKey', said -> 'params', condition, said ->> 'query',
    CAST(said ->> 'expiresAt' AS timestamptz), said -> 'notifiers', said ->> 'name', said ->> 'shownName', person)
  RETURNING *
$$;

-- Makes the alert monitoring-alerts/draft@1 wrote, or a group with its alerts, or tells its refusal.
CREATE FUNCTION create_monitoring_alert(environment text, person text, drafted json) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  a monitoring_alerts;
  asked text[];
  ids text[] := '{}';
  wrong text;
  said json;
BEGIN
  IF json_typeof(drafted -> 'refusal') = 'object' THEN
    RETURN as_json(CAST(drafted #>> '{refusal,status}' AS integer), drafted #> '{refusal,body}');
  END IF;
  IF json_typeof(drafted -> 'group') = 'null' THEN
    said := drafted #> '{alerts,0}';
    a := add_monitoring_alert(environment, person, said, CAST(said -> 'condition' AS jsonb));
    RETURN as_json(200, json_build_object('alert', monitoring_alert_shown(a)));
  END IF;
  asked := ARRAY(SELECT json_array_elements_text(drafted #> '{group,memberAlertIds}'));
  PERFORM 1 FROM monitoring_alerts m WHERE m.id = ANY (asked) ORDER BY m.id FOR UPDATE;
  SELECT CASE WHEN count(*) FILTER (WHERE m.environment_id = environment) < cardinality(asked) THEN 'Every alert must be in this environment'
    WHEN bool_or(m.capability_key = 'alerts.group') THEN 'A group can''t contain another group'
    WHEN bool_or(m.group_id IS NOT NULL) THEN 'An alert is already in a group'
    WHEN bool_or(m.lifecycle <> 'active') THEN 'Every alert must be active' END INTO wrong FROM monitoring_alerts m WHERE m.id = ANY (asked);
  IF wrong IS NOT NULL THEN RETURN as_json(422, json_build_object('error', wrong)); END IF;
  FOR said IN SELECT json_array_elements(drafted -> 'alerts') LOOP
    ids := ids || (add_monitoring_alert(environment, person, said, CAST(said -> 'condition' AS jsonb))).id;
  END LOOP;
  said := drafted #> '{group,alert}';
  a := add_monitoring_alert(environment, person, said, CAST(said -> 'condition' AS jsonb) || jsonb_build_object('memberAlertIds', asked || ids));
  UPDATE monitoring_alerts SET group_id = a.id, updated_at = now() WHERE id = ANY (asked || ids);
  RETURN as_json(200, json_build_object('alert', monitoring_alert_shown(a)));
END $$;

-- What a person does to an alert: resolves what it raised, stops it, or lets the alerts of a group speak for themselves again.
CREATE FUNCTION act_on_monitoring_alert(project text, person text, alert text, action text) RETURNS answer LANGUAGE plpgsql AS $$
DECLARE
  a monitoring_alerts;
  v monitoring_alert_events;
BEGIN
  SELECT m.* INTO a FROM monitoring_alerts m JOIN environments e ON e.id = m.environment_id AND e.project_id = project WHERE m.id = alert FOR UPDATE OF m;
  IF a.id IS NULL THEN RETURN as_json(404, json_build_object('error', 'Alert not found')); END IF;
  IF action = 'ungroup' THEN
    IF a.capability_key <> 'alerts.group' THEN RETURN as_json(409, json_build_object('error', 'Alert is not a group')); END IF;
    DELETE FROM monitoring_alerts WHERE id = a.id;
    RETURN as_json(200, json_build_object('alert', monitoring_alert_shown(a)));
  END IF;
  IF action = 'resolve' THEN
    UPDATE monitoring_alerts SET attention = 'clear', resolved_at = now(), resolved_by = person, lease = NULL, leased_until = NULL, updated_at = now()
    WHERE id = a.id AND attention = 'needs_attention' RETURNING * INTO a;
  ELSE
    UPDATE monitoring_alerts SET lifecycle = 'stopped', stopped_at = now(), stopped_by = person, lease = NULL, leased_until = NULL, updated_at = now()
    WHERE id = a.id AND lifecycle = 'active' RETURNING * INTO a;
  END IF;
  IF a.id IS NULL THEN RETURN as_json(409, json_build_object('error', format('Alert cannot be %s from its current state', CASE action WHEN 'resolve' THEN 'resolved' ELSE 'stopped' END))); END IF;
  IF action = 'stop' THEN UPDATE monitoring_alerts SET group_id = NULL, updated_at = now() WHERE group_id = a.id; END IF;
  INSERT INTO monitoring_alert_events (alert_id, type, at, actor_id) VALUES (a.id, CASE action WHEN 'resolve' THEN 'resolved' ELSE 'stopped' END, now(), person) RETURNING * INTO v;
  RETURN as_json(200, json_build_object('alert', monitoring_alert_shown(a), 'event', monitoring_event_shown(v)));
END $$;

-- Ends the alerts whose time is up and hands out those to evaluate now, each for two minutes.
CREATE FUNCTION take_monitoring_alerts(most integer) RETURNS TABLE (id text, lease text) LANGUAGE sql AS $$
  WITH over AS (
    UPDATE monitoring_alerts SET lifecycle = 'expired', attention = 'clear', lease = NULL, leased_until = NULL, updated_at = now()
    WHERE monitoring_alerts.id IN (SELECT m.id FROM monitoring_alerts m WHERE m.lifecycle = 'active' AND m.expires_at <= now() ORDER BY m.expires_at LIMIT most FOR UPDATE SKIP LOCKED)
    RETURNING monitoring_alerts.id
  ), told AS (INSERT INTO monitoring_alert_events (alert_id, type, at) SELECT over.id, 'expired', now() FROM over)
  UPDATE monitoring_alerts SET group_id = NULL, updated_at = now() WHERE group_id IN (SELECT over.id FROM over);
  DELETE FROM monitoring_alert_seen WHERE (alert_id, source_event_id) IN (SELECT s.alert_id, s.source_event_id FROM monitoring_alert_seen s WHERE s.expires_at < now() ORDER BY s.expires_at LIMIT most);
  UPDATE monitoring_alerts SET lease = new_id('lease_'), leased_until = now() + interval '2 minutes'
  WHERE monitoring_alerts.id IN (
    SELECT m.id FROM monitoring_alerts m JOIN environments e ON e.id = m.environment_id JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL
    JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
    WHERE m.lifecycle = 'active' AND COALESCE(m.next_evaluation_at, '-infinity') <= now() AND (m.leased_until IS NULL OR m.leased_until < now()) AND (m.expires_at IS NULL OR m.expires_at > now())
    ORDER BY COALESCE(m.next_evaluation_at, '-infinity') LIMIT most FOR UPDATE OF m SKIP LOCKED)
  RETURNING monitoring_alerts.id, monitoring_alerts.lease
$$;

-- Writes what an evaluation found, if its lease still holds, and tells the channels of what it raised unless a group speaks for it.
CREATE FUNCTION settle_monitoring_alert(alert text, by text, outcome json) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  a monitoring_alerts;
  v monitoring_alert_events;
  one json;
  fresh integer := COALESCE(json_array_length(outcome -> 'occurrences'), 0);
  raises boolean := EXISTS (SELECT 1 FROM json_array_elements(outcome -> 'events') e WHERE e ->> 'type' = 'raised');
BEGIN
  UPDATE monitoring_alerts m SET attention = COALESCE(outcome ->> 'attention', m.attention), observed_condition = COALESCE(outcome ->> 'observedCondition', m.observed_condition),
    observed_condition_changed_at = COALESCE(CAST(outcome ->> 'observedConditionChangedAt' AS timestamptz), m.observed_condition_changed_at),
    pending_met_since = CASE WHEN (outcome -> 'pendingMetSince') IS NULL THEN m.pending_met_since ELSE CAST(outcome ->> 'pendingMetSince' AS timestamptz) END,
    evaluator_state = COALESCE(outcome -> 'evaluatorState', m.evaluator_state), lifecycle = COALESCE(outcome ->> 'lifecycle', m.lifecycle),
    next_evaluation_at = CAST(outcome ->> 'nextEvaluationAt' AS timestamptz), last_evaluated_at = now(), lease = NULL, leased_until = NULL, updated_at = now(),
    occurrences_total = m.occurrences_total + fresh, last_occurrence_at = GREATEST(m.last_occurrence_at, CAST(outcome ->> 'latestAt' AS timestamptz)),
    occurrences_since_raise = CASE WHEN (outcome -> 'occurrences') IS NOT NULL AND raises THEN fresh ELSE m.occurrences_since_raise + fresh END
  WHERE m.id = alert AND m.lease = by RETURNING * INTO a;
  IF a.id IS NULL THEN RETURN false; END IF;
  INSERT INTO monitoring_alert_seen AS s (alert_id, source_event_id, expires_at) SELECT a.id, o ->> 'sourceEventId', CAST(o ->> 'expiresAt' AS timestamptz) FROM json_array_elements(outcome -> 'occurrences') o
  ON CONFLICT (alert_id, source_event_id) DO UPDATE SET expires_at = EXCLUDED.expires_at;
  FOR one IN SELECT json_array_elements(outcome -> 'events') LOOP
    INSERT INTO monitoring_alert_events (alert_id, type, at, facts, source_event_id) VALUES (a.id, one ->> 'type', CAST(one ->> 'at' AS timestamptz), one -> 'facts', one ->> 'sourceEventId') RETURNING * INTO v;
    CONTINUE WHEN v.type <> 'raised' OR NOT CAST(outcome ->> 'notify' AS boolean) OR EXISTS (SELECT 1 FROM monitoring_alerts g WHERE g.id = a.group_id AND g.lifecycle = 'active' AND (g.expires_at IS NULL OR g.expires_at > now()));
    INSERT INTO alerts (channel_id, environment_id, type, raised)
    SELECT c.id, a.environment_id, 'alert_raised', json_build_object('id', a.id, 'name', a.name, 'capabilityKey', a.capability_key, 'eventId', v.id, 'at', iso(v.at), 'facts', v.facts, 'channelId', c.id, 'errorTitle',
      (SELECT concat(error_name(r.error), ': ', error_message(r.error)) FROM runs r WHERE a.capability_key <> 'custom.query' AND r.environment_id = a.environment_id
        AND r.error_fingerprint = v.facts ->> 'error_fingerprint' ORDER BY r.finished_at DESC LIMIT 1))
    FROM (SELECT DISTINCT n ->> 'channelId' AS id FROM json_array_elements(a.notifiers) n) told JOIN alert_channels c ON c.id = told.id;
  END LOOP;
  RETURN true;
END $$;
