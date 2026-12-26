-- Chats that an agent of a person has with the agents of a project, through the MCP server, and what they say of the server.

-- One for each session: only the person and the client (a hash of its token) that started it go on with it. It is kept apart from
-- the session's own metadata, which anyone who may change the session can replace.
CREATE TABLE mcp_chats (
  session_id text PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  client text NOT NULL,
  chat_id text NOT NULL,
  -- What goes with every message.
  client_data json,
  -- The last record of the session's `out` that was read.
  last_seen bigint NOT NULL DEFAULT -1,
  -- Whether a reply was still on its way when it was last read.
  is_answering boolean NOT NULL DEFAULT false,
  -- Somebody is sending until then.
  busy_until timestamptz NOT NULL DEFAULT '-infinity',
  active_until timestamptz NOT NULL
);
CREATE INDEX mcp_chats_named ON mcp_chats (user_id, client, chat_id);

CREATE TABLE mcp_feedback (
  id text PRIMARY KEY DEFAULT new_id('feedback_'),
  user_id text NOT NULL,
  project_id text REFERENCES projects (id) ON DELETE SET NULL,
  type text NOT NULL,
  tool text,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The chat a client goes on with: the newest it has by that name, in an environment its person may still use.
CREATE FUNCTION mcp_chat(person text, asker text, chat text) RETURNS mcp_chats LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN (SELECT c FROM mcp_chats c JOIN sessions s ON s.id = c.session_id JOIN environments e ON e.id = s.environment_id AND e.archived_at IS NULL
    JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL JOIN organizations o ON o.id = e.organization_id AND o.deleted_at IS NULL
    JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person AND (e.member_id IS NULL OR e.member_id = m.id)
    WHERE c.user_id = person AND c.client = asker AND c.chat_id = chat AND c.active_until > now() ORDER BY s.created_at DESC LIMIT 1);
END $$;

-- Why a client cannot start a chat with an agent, or null.
CREATE FUNCTION mcp_chat_problem(environment text, person text, asker text, wanted text, chat text) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  s sessions := find_session(environment, chat);
  c mcp_chats := mcp_chat(person, asker, chat);
BEGIN
  IF c.session_id IS NOT NULL THEN RETURN format('Chat %s is already active with agent %s. Use send_agent_message to continue the conversation', to_json(chat), (SELECT to_json(task) FROM sessions WHERE id = c.session_id)); END IF;
  IF NOT EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted AND t.trigger_source = 'AGENT') THEN
    RETURN format('Agent %s not found in this environment. Use get_current_worker to see the agents it has', to_json(wanted));
  END IF;
  IF s.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM mcp_chats WHERE session_id = s.id;
  IF c.session_id IS NULL THEN RETURN 'This chat was not started here. Pass a new chatId to start another chat'; END IF;
  IF (c.user_id, c.client, s.task) IS DISTINCT FROM (person, asker, wanted) THEN RETURN 'This chat belongs to another client or agent. Pass a new chatId to start your own chat'; END IF;
  RETURN CASE session_ended(s) WHEN 'closed' THEN 'The session of this chat is closed. Pass a new chatId to start another chat' WHEN 'expired' THEN 'The session of this chat has expired. Pass a new chatId to start another chat' END;
END $$;

-- Starts a chat: its session with a first run, or the session it had, whose settings stay.
CREATE FUNCTION start_mcp_chat(made sessions, person text, asker text, data json, OUT problem text, OUT session_id text, OUT run_id text) RETURNS record LANGUAGE plpgsql AS $$
DECLARE
  s sessions;
  told answer;
BEGIN
  problem := mcp_chat_problem(made.environment_id, person, asker, made.task, made.external_id);
  IF problem IS NOT NULL THEN RETURN; END IF;
  s := find_session(made.environment_id, made.external_id);
  IF s.id IS NOT NULL THEN made.trigger_config := s.trigger_config; made.run_options := s.run_options; END IF;
  told := open_session(made, '');
  IF told.status NOT IN (200, 201) THEN problem := CAST(told.body AS json) ->> 'error'; RETURN; END IF;
  s := find_session(made.environment_id, made.external_id);
  session_id := s.id;
  run_id := s.current_run_id;
  -- What it said before is not said again.
  INSERT INTO mcp_chats AS c (session_id, user_id, client, chat_id, client_data, last_seen, active_until)
  VALUES (s.id, person, asker, made.external_id, data, COALESCE((SELECT next FROM streams WHERE id = session_stream(s.environment_id, session_key(s), 'out')), 0) - 1, now() + interval '24 hours')
  ON CONFLICT ON CONSTRAINT mcp_chats_pkey DO UPDATE SET client_data = excluded.client_data, last_seen = excluded.last_seen, is_answering = false, busy_until = '-infinity', active_until = excluded.active_until
  WHERE (c.user_id, c.client) = (person, asker);
  -- Another client made it at this very moment.
  IF NOT FOUND THEN RAISE EXCEPTION 'chat % was started by another client', to_json(made.external_id); END IF;
END $$;

-- Sends a message to a chat once the reply before it was read to its end. `left_run` alone: not sent yet, for that run is still stopping.
CREATE FUNCTION tell_mcp_chat(chat text, said text, is_over boolean, seen bigint, OUT is_sent boolean, OUT problem text, OUT left_run text) RETURNS record LANGUAGE plpgsql AS $$
DECLARE
  c mcp_chats;
  s sessions;
  told record;
BEGIN
  is_sent := false;
  UPDATE mcp_chats SET last_seen = seen, is_answering = NOT is_over WHERE session_id = chat RETURNING * INTO c;
  IF NOT is_over THEN RETURN; END IF;
  SELECT * INTO s FROM sessions WHERE id = chat;
  SELECT * INTO told FROM append_to_session(s.environment_id, s.id, 'in', '', CAST(json_build_object('kind', 'message', 'payload', present_members(json_build_object(
    'message', json_build_object('id', new_id('msg-'), 'role', 'user', 'parts', json_build_array(json_build_object('type', 'text', 'text', said))), 'chatId', c.chat_id, 'trigger', 'submit-message', 'metadata', c.client_data))) AS text), NULL, false);
  left_run := told.left_run;
  IF left_run IS NOT NULL THEN RETURN; END IF;
  IF (told.answered).status <> 200 THEN
    problem := CASE session_ended(s) WHEN 'closed' THEN 'The session of this chat is closed, so nothing was sent. Use start_agent_chat with a new chatId' WHEN 'expired' THEN 'The session of this chat has expired, so nothing was sent. Use start_agent_chat with a new chatId'
      ELSE format('The message was refused: %s. Nothing was sent', CAST((told.answered).body AS json) ->> 'error') END;
    UPDATE mcp_chats SET busy_until = '-infinity' WHERE session_id = chat;
    RETURN;
  END IF;
  UPDATE mcp_chats SET is_answering = true WHERE session_id = chat;
  is_sent := true;
END $$;
