-- The page of an agent, and the playground where a person talks to one.

-- A session made in the playground is a test, as the original marks it.
ALTER TABLE sessions ADD COLUMN is_test boolean NOT NULL DEFAULT false;

-- What the playground remembers of a conversation. The session itself, its messages and runs are apart, and stay when this goes.
CREATE TABLE playground_conversations (
  id text PRIMARY KEY DEFAULT 'conversation_' || replace(CAST(gen_random_uuid() AS text), '-', ''),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  person_id text NOT NULL REFERENCES blok_auth_users (id) ON DELETE CASCADE,
  agent text NOT NULL,
  chat_id text NOT NULL,
  title text NOT NULL DEFAULT 'New conversation',
  run_id text REFERENCES runs (id) ON DELETE SET NULL,
  client_data json,
  messages json,
  last_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (environment_id, chat_id)
);
CREATE INDEX playground_conversations_by_person ON playground_conversations (environment_id, agent, person_id, updated_at DESC);
CREATE INDEX playground_conversations_run ON playground_conversations (run_id) WHERE run_id IS NOT NULL;

CREATE INDEX sessions_by_task ON sessions (environment_id, task, created_at);

-- The agents of the version that runs now.
CREATE FUNCTION agents_of(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('slug', t.task, 'filePath', t.file_path, 'triggerSource', 'AGENT', 'config', t.agent, 'payloadSchema', t.payload_schema) ORDER BY t.task), '[]')
  FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND trigger_source(t.trigger_source) = 'AGENT'
$$;

CREATE FUNCTION playground_page(e environments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('agents', agents_of(e.id), 'versions', (SELECT COALESCE(json_agg(v.version ORDER BY v.created_at DESC), '[]') FROM (SELECT w.version, w.created_at FROM workers w WHERE w.environment_id = e.id ORDER BY w.created_at DESC LIMIT 20) v),
    'regions', project_regions(e.project_id), 'isDev', e.type = 'DEVELOPMENT')
$$;

-- The conversations a person had with an agent lately, and the one the page goes on with.
CREATE FUNCTION playground_agent_page(environment text, wanted text, person text, going_on text, token text, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH recent AS (
    SELECT c.*, r.status, run_status(r) AS shown, r.finished_at IS NULL AND r.id IS NOT NULL AS active
    FROM (SELECT * FROM playground_conversations p WHERE p.environment_id = environment AND p.agent = wanted AND p.person_id = person ORDER BY p.updated_at DESC LIMIT 10) c LEFT JOIN runs r ON r.id = c.run_id
  )
  SELECT json_build_object('agent', json_build_object('slug', t.task, 'filePath', t.file_path, 'type', COALESCE(t.agent ->> 'type', 'unknown'), 'clientDataSchema', t.payload_schema),
    'recentConversations', (SELECT COALESCE(json_agg(json_build_object('id', c.id, 'chatId', c.chat_id, 'title', c.title, 'agentSlug', c.agent, 'runFriendlyId', c.run_id, 'runStatus', c.shown, 'clientData', c.client_data,
      'messages', c.messages, 'lastEventId', c.last_event_id, 'isActive', c.active, 'createdAt', iso(c.created_at), 'updatedAt', iso(c.updated_at)) ORDER BY c.updated_at DESC), '[]') FROM recent c),
    'activeConversation', (SELECT json_build_object('chatId', c.chat_id, 'runFriendlyId', c.run_id, 'publicAccessToken', CASE WHEN c.active THEN token END, 'clientData', c.client_data, 'messages', c.messages, 'lastEventId', c.last_event_id) FROM recent c WHERE c.id = going_on),
    'apiOrigin', origin)
  FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted AND trigger_source(t.trigger_source) = 'AGENT'
$$;

-- Opens the session of a conversation with its run, or renews it, and keeps the conversation. `answer` is that of open_session.
CREATE FUNCTION start_conversation(made sessions, person text, said_title text, client_data json, token text, OUT problem text, OUT run text, OUT conversation text) LANGUAGE plpgsql AS $$
DECLARE
  a answer;
BEGIN
  -- The chat of another person is not to be taken over by its name.
  IF EXISTS (SELECT 1 FROM playground_conversations c WHERE c.environment_id = made.environment_id AND c.chat_id = made.external_id AND c.person_id <> person) THEN
    problem := 'This conversation is not yours';
    RETURN;
  END IF;
  a := open_session(made, token);
  IF a.status >= 400 THEN problem := CAST(a.body AS json) ->> 'error'; RETURN; END IF;
  run := CAST(a.body AS json) ->> 'runId';
  UPDATE sessions s SET is_test = true WHERE s.environment_id = made.environment_id AND s.external_id = made.external_id AND NOT s.is_test;
  INSERT INTO playground_conversations AS c (environment_id, person_id, agent, chat_id, title, run_id, client_data) VALUES (made.environment_id, person, made.task, made.external_id, said_title, run, start_conversation.client_data)
  ON CONFLICT (environment_id, chat_id) DO UPDATE SET run_id = excluded.run_id, client_data = excluded.client_data, updated_at = now(),
    -- A session renewed has no message to be named after, and keeps the name it has.
    title = CASE WHEN excluded.title = 'New conversation' THEN c.title ELSE excluded.title END
  RETURNING c.id INTO conversation;
END
$$;

-- As in 0108, where a session was a test when its run was.
CREATE FUNCTION session_is_test(s sessions, r runs) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT s.is_test OR COALESCE(r.is_test, false) $$;

-- Bars of one number each, with the empty ones too.
CREATE FUNCTION number_chart(since timestamptz, until timestamptz, step integer, name text, bars numeric[], amounts double precision[]) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_build_object('data', COALESCE(json_agg(json_build_object('bucket', b * 1000, name, COALESCE((SELECT sum(a) FROM unnest(bars, amounts) x (at, a) WHERE x.at = b), 0)) ORDER BY b), '[]'), 'statuses', json_build_array(name))
  FROM generate_series(CAST(floor(extract(epoch FROM since) / step) AS bigint) * step, CAST(ceil(extract(epoch FROM until) / step) AS bigint) * step - step, step) b
$$;

-- The page of an agent: that of a task, with its sessions and what its models cost over the time asked for.
CREATE FUNCTION agent_page(e environments, wanted text, asked jsonb, person text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT since, until, chart_step(since, until) AS step FROM (SELECT GREATEST(s.since, now() - interval '5 years') AS since, LEAST(s.until, now()) AS until
      FROM asked_since(CASE WHEN COALESCE(asked ->> 'period', asked ->> 'from', asked ->> 'to') IS NULL THEN asked || '{"period": "7d"}' ELSE asked END) s) s
  ), counted AS (
    SELECT extract(epoch FROM chart_bar(s.created_at, w.step)) AS b, session_state(s) AS state, count(*) AS n FROM w JOIN sessions s ON s.environment_id = e.id AND s.task = wanted AND s.created_at >= w.since AND s.created_at < w.until GROUP BY 1, 2
  ), called AS (
    SELECT extract(epoch FROM chart_bar(l.started_at, w.step)) AS b, l.model, count(*) AS calls, sum(l.cost) AS cost, sum(l.total_tokens) AS tokens
    FROM w JOIN llm_calls l ON l.environment_id = e.id AND l.task = wanted AND l.started_at >= w.since AND l.started_at < w.until GROUP BY 1, 2
  )
  SELECT joined_members(task_page(e, wanted, asked || jsonb_build_object('tab', COALESCE(asked ->> 'tab', 'sessions'))), json_build_object(
    'upgradeSessions', e.type <> 'DEVELOPMENT', 'canWriteDeployments', true,
    'agent', json_build_object('slug', t.task, 'type', t.agent ->> 'type', 'model', t.agent ->> 'model', 'instructions', t.agent ->> 'instructions'),
    'sessionActivity', (SELECT json_build_object('data', json_agg(json_build_object('bucket', b * 1000, 'ACTIVE', COALESCE((SELECT n FROM counted c WHERE c.b = g.b AND state = 'ACTIVE'), 0),
        'CLOSED', COALESCE((SELECT n FROM counted c WHERE c.b = g.b AND state = 'CLOSED'), 0), 'EXPIRED', COALESCE((SELECT n FROM counted c WHERE c.b = g.b AND state = 'EXPIRED'), 0)) ORDER BY b), 'statuses', '["ACTIVE", "CLOSED", "EXPIRED"]'::json)
      FROM generate_series(CAST(floor(extract(epoch FROM w.since) / w.step) AS bigint) * w.step, CAST(ceil(extract(epoch FROM w.until) / w.step) AS bigint) * w.step - w.step, w.step) g (b)),
    'llmCostActivity', number_chart(w.since, w.until, w.step, 'cost', ARRAY(SELECT b FROM called ORDER BY b, model), ARRAY(SELECT cost FROM called ORDER BY b, model)),
    'llmTokenActivity', number_chart(w.since, w.until, w.step, 'tokens', ARRAY(SELECT b FROM called ORDER BY b, model), ARRAY(SELECT tokens FROM called ORDER BY b, model)),
    'modelUsage', (SELECT COALESCE(json_agg(json_build_object('model', model, 'calls', calls, 'cost', cost) ORDER BY calls DESC, model), '[]') FROM (SELECT model, sum(calls) AS calls, sum(cost) AS cost FROM called WHERE model <> '' GROUP BY model ORDER BY 2 DESC, 1 LIMIT 3) m),
    'sessionList', sessions_page(e.id, person, (SELECT COALESCE(jsonb_object_agg(k, v), '{}') FROM jsonb_each(asked) a (k, v) WHERE k IN ('period', 'from', 'to') OR k IN ('cursor', 'direction') AND COALESCE(asked ->> 'tab', 'sessions') = 'sessions')
      || jsonb_build_object('taskIdentifiers', wanted))))
  FROM w, worker_tasks t WHERE t.worker_id = current_worker(e.id) AND t.task = wanted
$$;

CREATE OR REPLACE FUNCTION sessions_page(environment text, person text, asked jsonb, size integer DEFAULT 25) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT w.*, asked ->> 'direction' = 'backward' AS backward, NULLIF(asked ->> 'cursor', '') AS edge, asked_list(asked, 'types') AS types, asked_list(asked, 'taskIdentifiers') AS tasks,
      NULLIF(asked ->> 'externalId', '') AS external_id, asked_list(asked, 'tags') AS tags, asked_list(asked, 'statuses') AS statuses,
      COALESCE(NULLIF(NULLIF(asked ->> 'period', ''), 'all'), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NOT NULL AS has_window
    FROM asked_since(asked) w
  ), items AS (
    SELECT s.id, row_number() OVER (ORDER BY CASE WHEN q.backward THEN s.id COLLATE "C" END, s.id COLLATE "C" DESC) AS place
    FROM q JOIN sessions s ON s.environment_id = environment AND s.created_at BETWEEN q.since AND q.until
    WHERE (q.types IS NULL OR s.type = ANY (q.types)) AND (q.tasks IS NULL OR s.task = ANY (q.tasks)) AND (q.external_id IS NULL OR s.external_id = q.external_id OR s.id = q.external_id)
      AND (q.tags IS NULL OR s.tags && q.tags) AND (q.statuses IS NULL OR session_state(s) = ANY (q.statuses))
      AND CASE WHEN q.edge IS NULL THEN true WHEN q.backward THEN s.id COLLATE "C" > q.edge ELSE s.id COLLATE "C" < q.edge END
    ORDER BY place LIMIT size + 1
  ), page AS (
    SELECT s.* FROM items i JOIN sessions s USING (id) WHERE i.place <= size
  )
  SELECT json_build_object(
    'sessions', COALESCE((SELECT json_agg(json_build_object('id', s.id, 'friendlyId', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'isTest', session_is_test(s, r), 'tags', session_tags(s),
      'status', session_state(s), 'closedAt', iso(s.closed_at), 'closedReason', s.closed_reason, 'expiresAt', iso(s.expires_at), 'createdAt', iso(s.created_at), 'updatedAt', iso(s.updated_at),
      'environment', environment_choice(e, person), 'currentRunFriendlyId', r.id) ORDER BY s.id COLLATE "C" DESC)
      FROM page p JOIN sessions s ON s.id = p.id JOIN environments e ON e.id = s.environment_id LEFT JOIN runs r ON r.id = s.current_run_id), '[]'),
    'pagination', cursors(asked, (SELECT count(*) FROM items), size, (SELECT max(id COLLATE "C") FROM page), (SELECT min(id COLLATE "C") FROM page)),
    'filters', json_build_object('types', COALESCE(q.types, '{}'), 'taskIdentifiers', COALESCE(q.tasks, '{}'), 'externalId', q.external_id, 'tags', COALESCE(q.tags, '{}'), 'statuses', COALESCE(q.statuses, '{}'),
      'from', CASE WHEN q.has_window THEN iso(NULLIF(q.since, '-infinity')) END, 'to', CASE WHEN q.has_window THEN iso(NULLIF(q.until, 'infinity')) END),
    'possibleTasks', COALESCE((SELECT json_agg(json_build_object('slug', t.task, 'isInLatestDeployment', true) ORDER BY t.task) FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND trigger_source(t.trigger_source) = 'AGENT'), '[]'),
    'hasFilters', COALESCE(q.types, q.tasks, q.tags, q.statuses) IS NOT NULL OR q.external_id IS NOT NULL OR q.has_window,
    'hasAnySessions', EXISTS (SELECT 1 FROM sessions s WHERE s.environment_id = environment))
  FROM q
$$;

CREATE OR REPLACE FUNCTION session_shown(environment text, named text, person text, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', s.id, 'friendlyId', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'isTest', session_is_test(s, now_on), 'tags', session_tags(s), 'metadata', s.metadata,
    'triggerConfig', shown_config(s), 'streamBasinName', NULL, 'closedAt', iso(s.closed_at), 'closedReason', s.closed_reason, 'expiresAt', iso(s.expires_at), 'createdAt', iso(s.created_at), 'updatedAt', iso(s.updated_at),
    'environment', environment_choice(e, person),
    'currentRun', CASE WHEN now_on.id IS NOT NULL THEN json_build_object('friendlyId', now_on.id, 'status', run_status(now_on), 'version', now_on.locked_version) END,
    'runs', COALESCE((SELECT json_agg(json_build_object('id', l.run_id, 'runFriendlyId', l.run_id, 'reason', l.reason, 'triggeredAt', iso(l.created_at),
        'run', json_build_object('friendlyId', l.run_id, 'status', l.status, 'version', l.version),
        'handover', CASE WHEN l.handover IS NOT NULL THEN CAST(CAST(l.handover AS jsonb) || jsonb_build_object('reason', l.reason, 'at', iso(l.created_at),
          'from', CASE WHEN l.before IS NOT NULL THEN jsonb_build_object('friendlyId', l.before, 'version', l.version_before) END, 'to', jsonb_build_object('friendlyId', l.run_id, 'version', l.version)) AS json) END)
        ORDER BY l.created_at DESC, l.run_id DESC) FROM (
          SELECT c.*, run_status(r) AS status, r.locked_version AS version, lag(c.run_id) OVER earlier AS before, lag(r.locked_version) OVER earlier AS version_before
          FROM (SELECT * FROM session_runs WHERE session_id = s.id ORDER BY created_at DESC, run_id DESC LIMIT 51) c JOIN runs r ON r.id = c.run_id WINDOW earlier AS (ORDER BY c.created_at, c.run_id)
          ORDER BY c.created_at DESC, c.run_id DESC LIMIT 50) l), '[]'),
    'agentView', json_build_object('publicAccessToken', '', 'apiOrigin', origin, 'sessionId', session_key(s), 'initialMessages', '[]'::json, 'transcriptFailed', false))
  FROM find_session(environment, named) s JOIN environments e ON e.id = s.environment_id LEFT JOIN runs now_on ON now_on.id = s.current_run_id
  WHERE s.id IS NOT NULL
$$;

-- As in 0115, with the page an agent has now.
CREATE OR REPLACE FUNCTION task_path(environment text, wanted text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT environment_path(environment) || COALESCE((SELECT CASE trigger_source(t.trigger_source) WHEN 'SCHEDULED' THEN '/tasks/scheduled/' WHEN 'WEBHOOK' THEN '/webhooks/' WHEN 'AGENT' THEN '/agents/' ELSE '/tasks/standard/' END || url_encoded(t.task)
    FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted), '/runs?tasks=' || url_encoded(wanted) || '&rootOnly=false')
$$;

-- Tells the playground to look again when something is written to the session it shows. The address of a page names the chat and
-- not its environment, so chats of one name in two environments wake each other, and each still reads only its own.
CREATE FUNCTION tell_chat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('blok_kv', 'p * ' || json_build_object('c', channel, 'm', NULL)) FROM followers
  WHERE channel = 'chat:' || substr(NEW.stream_id, strpos(NEW.stream_id, '::') + 2) AND until > now();
  RETURN NULL;
END
$$;
CREATE TRIGGER tell_chat AFTER INSERT ON stream_records FOR EACH ROW WHEN (starts_with(NEW.stream_id, 'session:')) EXECUTE FUNCTION tell_chat();
