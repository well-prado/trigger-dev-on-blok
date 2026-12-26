-- How an agent signs in to the MCP server by itself (OAuth 2.1 with PKCE), and what an organization lets agents do.

-- What a person can agree to, in the words of the page that asks.
CREATE FUNCTION oauth_scopes() RETURNS TABLE (n integer, scope text, label text) LANGUAGE sql IMMUTABLE AS $$ VALUES
    (1, 'manage:project', 'Manage project settings, and rename and delete projects'),
    (2, 'read:alerts', 'Read alerts'),
    (3, 'read:batch', 'Read batches'),
    (4, 'read:branches', 'Read branches'),
    (5, 'read:deployments', 'Read deployments'),
    (6, 'read:environments', 'Read environments'),
    (7, 'read:envvars', 'Read environment variable names'),
    (8, 'read:errors', 'Read errors'),
    (9, 'read:organizations', 'Read organizations'),
    (10, 'read:projects', 'Read projects'),
    (11, 'read:prompts', 'Read prompts'),
    (12, 'read:query', 'Run read-only queries'),
    (13, 'read:queues', 'Read queues'),
    (14, 'read:runs', 'Read runs'),
    (15, 'read:sessions', 'Read sessions'),
    (16, 'read:tasks', 'Read tasks'),
    (17, 'read:waitpoints', 'Read waitpoints'),
    (18, 'read:webhooks', 'Read webhooks'),
    (19, 'trigger:tasks', 'Trigger tasks'),
    (20, 'update:prompts', 'Update prompts'),
    (21, 'write:alerts', 'Create, change, stop, resolve, group and delete alerts'),
    (22, 'write:batch', 'Manage batches'),
    (23, 'write:branches', 'Manage preview branches'),
    (24, 'write:deployments', 'Manage deployments'),
    (25, 'write:errors', 'Resolve and ignore errors'),
    (26, 'write:projects', 'Create projects'),
    (27, 'write:query', 'Run queries'),
    (28, 'write:runs', 'Cancel and replay runs'),
    (29, 'write:sessions', 'Send to and end agent sessions, change their tags and metadata, and delete your playground conversations'),
    (30, 'write:tasks', 'Manage tasks'),
    (31, 'write:waitpoints', 'Complete waitpoints'),
    (32, 'write:webhooks', 'Manage webhooks')
$$;

-- An application: one that registered, or one whose id is the address of a document that says what it is.
CREATE TABLE oauth_clients (
  id text PRIMARY KEY DEFAULT CAST(gen_random_uuid() AS text),
  -- What the application calls itself in every request.
  client_id text NOT NULL UNIQUE,
  is_document boolean NOT NULL,
  -- What it says its name is, as it said it, and with what cannot be seen written out. Nobody checked it.
  name text,
  shown_name text,
  redirect_uris text[] NOT NULL,
  -- The same registration gives the same client.
  registration_hash text UNIQUE,
  -- One application on many computers: its addresses without the port, and its name.
  family text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz NOT NULL DEFAULT now(),
  -- Until when what its document says counts.
  read_until timestamptz
);
CREATE INDEX oauth_clients_family ON oauth_clients (family);

-- What a person's yes gives an agent is a personal token that nobody is told: those it holds are made from it, and end with it.
ALTER TABLE personal_tokens ADD COLUMN oauth_client_id text REFERENCES oauth_clients (id);
CREATE INDEX personal_tokens_client ON personal_tokens (oauth_client_id, user_id) WHERE oauth_client_id IS NOT NULL;

-- One sign-in, from the question to its person until the agent trades the code.
CREATE TABLE oauth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients (id) ON DELETE CASCADE,
  user_id text NOT NULL,
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  scopes text[] NOT NULL,
  resource text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  -- What it was traded for. A code that comes back was stolen, and ends it.
  token_id text REFERENCES personal_tokens (id)
);
CREATE INDEX oauth_codes_created ON oauth_codes (created_at);

-- What an agent renews its access with, once each.
CREATE TABLE oauth_refresh_tokens (
  token_hash text PRIMARY KEY,
  token_id text NOT NULL REFERENCES personal_tokens (id),
  scopes text[] NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX oauth_refresh_tokens_token ON oauth_refresh_tokens (token_id);

-- What an organization lets agents do; without a row, they may come in and are asked before each change.
CREATE TABLE mcp_policies (
  organization_id text PRIMARY KEY REFERENCES organizations (id),
  allow_mcp boolean NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp())
);
CREATE TABLE mcp_tool_policies (
  organization_id text NOT NULL REFERENCES organizations (id),
  tool text NOT NULL,
  -- Agents that signed in do it without asking their person.
  skips boolean NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', clock_timestamp()),
  PRIMARY KEY (organization_id, tool)
);
CREATE TABLE mcp_blocks (
  id text PRIMARY KEY DEFAULT 'mcpb_' || replace(CAST(gen_random_uuid() AS text), '-', ''),
  organization_id text NOT NULL REFERENCES organizations (id),
  user_id text NOT NULL,
  -- All the registrations of one application.
  family text NOT NULL,
  blocked_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id, family)
);

-- Which application asks, on the page where its person approves a call.
ALTER TABLE mcp_confirmations ADD COLUMN client text;

-- What a person knows an application by, wherever it is named on one line.
CREATE FUNCTION oauth_client_named(p_token text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN c.is_document THEN COALESCE(c.shown_name || ' (' || substring(c.client_id FROM '^https://([^/]+)') || ')', substring(c.client_id FROM '^https://([^/]+)'))
    ELSE COALESCE('"' || c.shown_name || '" (unverified)', 'Unverified application') END
  FROM personal_tokens t JOIN oauth_clients c ON c.id = t.oauth_client_id WHERE t.id = p_token
$$;

-- Why an organization does not let a caller in by the MCP server, or null when it does. `p_caller` is token:<id>.
CREATE FUNCTION mcp_refusal(p_organization text, p_caller text) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
  org organizations;
BEGIN
  SELECT * INTO org FROM organizations o WHERE o.id = p_organization;
  IF EXISTS (SELECT FROM mcp_policies p WHERE p.organization_id = org.id AND NOT p.allow_mcp) THEN
    RETURN 'Organization ' || org.slug || ' does not allow MCP access. Nothing changed.';
  ELSIF EXISTS (SELECT FROM personal_tokens t JOIN oauth_clients c ON c.id = t.oauth_client_id
      JOIN mcp_blocks b ON b.organization_id = org.id AND b.user_id = t.user_id AND b.family = c.family WHERE t.id = substr(p_caller, 7)) THEN
    RETURN 'Organization ' || org.slug || ' has blocked your connection through this MCP client. Nothing changed.';
  END IF;
  RETURN NULL;
END $$;

-- As `ask_mcp_confirmation`, but SKIPPED when the organization lets agents that signed in do this without asking. A question that waits is then
-- over, while an answer already given still counts.
CREATE FUNCTION ask_mcp_person(p_id text, p_user text, p_hash text, p_tool text, p_target text, p_preview text, p_cut boolean, p_token text, p_organization text)
RETURNS TABLE (id text, state text) LANGUAGE plpgsql AS $$
DECLARE
  client_name text := oauth_client_named(p_token);
BEGIN
  IF client_name IS NOT NULL AND EXISTS (SELECT FROM mcp_tool_policies t WHERE t.organization_id = p_organization AND t.tool = p_tool AND t.skips) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('mcp-confirmation:' || p_user || ':' || p_hash, 0));
    DELETE FROM mcp_confirmations c WHERE c.user_id = p_user AND c.asked_hash = p_hash AND c.approved_at IS NULL AND c.denied_at IS NULL;
    IF NOT EXISTS (SELECT FROM mcp_confirmations c WHERE c.user_id = p_user AND c.asked_hash = p_hash AND c.used_at IS NULL AND c.expires_at > now()) THEN
      RETURN QUERY SELECT p_id, 'SKIPPED';
      RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT * FROM ask_mcp_confirmation(p_id, p_user, p_hash, p_tool, p_target, p_preview, p_cut);
  UPDATE mcp_confirmations c SET client = client_name WHERE c.id = p_id AND client_name IS NOT NULL;
END $$;

-- What a use of an access takes: those that the agent asks for, no longer than what the person gave.
CREATE TYPE oauth_answer AS (error text, description text, user_id text, token_id text, token_hash text, client_id text, scopes text[], seconds integer);

CREATE FUNCTION oauth_refused(p_error text, p_description text) RETURNS oauth_answer LANGUAGE sql IMMUTABLE AS
  $$ SELECT ROW(p_error, p_description, NULL, NULL, NULL, NULL, NULL, NULL)::oauth_answer $$;

CREATE FUNCTION end_personal_token(p_id text) RETURNS void LANGUAGE sql AS
  $$ UPDATE personal_tokens SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL $$;

-- Gives the agent a new token to renew with, and says how the one it works with is signed.
CREATE FUNCTION oauth_issue(p_token text, p_client text, p_scopes text[], p_refresh_hash text) RETURNS oauth_answer LANGUAGE plpgsql AS $$
DECLARE
  given personal_tokens;
BEGIN
  SELECT * INTO given FROM personal_tokens t WHERE t.id = p_token;
  INSERT INTO oauth_refresh_tokens (token_hash, token_id, scopes, expires_at) VALUES (p_refresh_hash, p_token, p_scopes, now() + interval '30 days');
  UPDATE oauth_clients SET used_at = now() WHERE client_id = p_client AND used_at < now() - interval '1 hour';
  RETURN ROW(NULL, NULL, given.user_id, given.id, given.token_hash, p_client, p_scopes,
    greatest(1, least(3600, CAST(extract(epoch FROM given.expires_at - now()) AS integer))))::oauth_answer;
END $$;

-- Trades an approved code for a connection of 90 days, that ends after 30 without use. A person has at most 10 with one client.
CREATE FUNCTION oauth_trade(p_code_hash text, p_client text, p_redirect text, p_verifier text, p_resource text, p_id text, p_token_hash text, p_refresh_hash text)
RETURNS oauth_answer LANGUAGE plpgsql AS $$
DECLARE
  code oauth_codes;
  app oauth_clients;
BEGIN
  -- Two trades of one code take turns.
  SELECT * INTO code FROM oauth_codes c WHERE c.code_hash = p_code_hash AND c.created_at > now() - interval '10 minutes' FOR UPDATE;
  IF code.approved_at IS NULL THEN RETURN oauth_refused('invalid_grant', 'Invalid, expired or unapproved code'); END IF;
  SELECT * INTO app FROM oauth_clients c WHERE c.id = code.client_id;
  IF app.client_id <> p_client OR code.redirect_uri <> p_redirect THEN
    RETURN oauth_refused('invalid_grant', 'Code was issued to another client or redirect_uri');
  ELSIF code.challenge <> rtrim(translate(encode(sha256(convert_to(p_verifier, 'UTF8')), 'base64'), '+/', '-_'), '=') THEN
    RETURN oauth_refused('invalid_grant', 'PKCE verification failed');
  ELSIF p_resource <> code.resource THEN
    RETURN oauth_refused('invalid_target', 'resource does not match the code');
  ELSIF code.token_id IS NOT NULL THEN
    PERFORM end_personal_token(code.token_id);
    RETURN oauth_refused('invalid_grant', 'Code already used');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('oauth-connection:' || code.user_id || ':' || app.id, 0));
  INSERT INTO personal_tokens (id, user_id, name, token_hash, token_hint, idle_timeout_seconds, expires_at, last_used_at, oauth_client_id)
    VALUES (p_id, code.user_id, COALESCE(app.shown_name, 'MCP client') || ' (MCP)', p_token_hash, 'OAuth', 30 * 86400, now() + interval '90 days', now(), app.id);
  UPDATE oauth_codes c SET token_id = p_id WHERE c.code_hash = p_code_hash;
  UPDATE personal_tokens SET revoked_at = now() WHERE id IN (SELECT t.id FROM personal_tokens t
    WHERE t.user_id = code.user_id AND t.oauth_client_id = app.id AND t.revoked_at IS NULL AND t.expires_at > now() ORDER BY t.created_at DESC, t.id DESC OFFSET 10);
  RETURN oauth_issue(p_id, app.client_id, code.scopes, p_refresh_hash);
END $$;

-- Renews an access. A token to renew with that comes back was stolen by one of the two who used it, so the connection ends.
CREATE FUNCTION oauth_renew(p_hash text, p_client text, p_scope text, p_refresh_hash text) RETURNS oauth_answer LANGUAGE plpgsql AS $$
DECLARE
  used oauth_refresh_tokens;
  given personal_tokens;
  wanted text[];
BEGIN
  SELECT * INTO used FROM oauth_refresh_tokens r WHERE r.token_hash = p_hash FOR UPDATE;
  SELECT * INTO given FROM personal_tokens t WHERE t.id = used.token_id;
  IF NOT EXISTS (SELECT FROM oauth_clients c WHERE c.id = given.oauth_client_id AND c.client_id = p_client) THEN
    RETURN oauth_refused('invalid_grant', 'Invalid refresh token');
  ELSIF used.used_at IS NOT NULL THEN
    PERFORM end_personal_token(given.id);
    RETURN oauth_refused('invalid_grant', 'Refresh token already used');
  ELSIF used.expires_at <= now() OR given.revoked_at IS NOT NULL OR given.expires_at <= now()
      OR COALESCE(given.last_used_at, given.created_at) + make_interval(secs => given.idle_timeout_seconds) <= now() THEN
    RETURN oauth_refused('invalid_grant', 'Grant expired or revoked');
  END IF;
  wanted := CASE WHEN p_scope <> '' THEN ARRAY(SELECT DISTINCT unnest(regexp_split_to_array(btrim(p_scope), '\s+'))) ELSE used.scopes END;
  IF NOT wanted <@ used.scopes THEN RETURN oauth_refused('invalid_scope', 'scope exceeds the grant'); END IF;

  UPDATE oauth_refresh_tokens r SET used_at = now() WHERE r.token_hash = p_hash;
  UPDATE personal_tokens SET last_used_at = now() WHERE id = given.id;
  RETURN oauth_issue(given.id, p_client, wanted, p_refresh_hash);
END $$;

-- What the agent asks for tokens with, a code or what the last answer gave to renew it.
CREATE FUNCTION oauth_token(said json, p_id text, p_token_hash text, p_refresh_hash text) RETURNS oauth_answer LANGUAGE plpgsql AS $$
DECLARE
  hash text := encode(sha256(convert_to(COALESCE(said ->> 'code', said ->> 'refresh_token', ''), 'UTF8')), 'hex');
  given text[] := ARRAY(SELECT e.key FROM json_each_text(said) e WHERE e.value <> '');
BEGIN
  IF said ->> 'grant_type' = 'authorization_code' THEN
    IF NOT given @> ARRAY['code', 'client_id', 'redirect_uri', 'code_verifier'] THEN RETURN oauth_refused('invalid_request', 'code, client_id, redirect_uri and code_verifier are required'); END IF;
    RETURN oauth_trade(hash, said ->> 'client_id', said ->> 'redirect_uri', said ->> 'code_verifier', said ->> 'resource', p_id, p_token_hash, p_refresh_hash);
  ELSIF said ->> 'grant_type' = 'refresh_token' THEN
    IF NOT given @> ARRAY['refresh_token', 'client_id'] THEN RETURN oauth_refused('invalid_request', 'refresh_token and client_id are required'); END IF;
    RETURN oauth_renew(hash, said ->> 'client_id', said ->> 'scope', p_refresh_hash);
  END IF;
  RETURN oauth_refused('unsupported_grant_type', 'Unsupported grant_type');
END $$;

-- The code of an agent that waits for the answer of this person.
CREATE FUNCTION waiting_oauth_code(p_code_hash text, p_user text) RETURNS SETOF oauth_codes LANGUAGE sql STABLE AS $$
  SELECT * FROM oauth_codes c WHERE c.code_hash = p_code_hash AND c.user_id = p_user AND c.approved_at IS NULL AND c.created_at > now() - interval '10 minutes'
$$;

-- What the page shows of who asks and for what. Null when the code is no agent's.
CREATE FUNCTION oauth_consent(p_code_hash text, p_user text, p_state text, p_csrf text) RETURNS json LANGUAGE plpgsql STABLE AS $$
DECLARE
  code oauth_codes;
  app oauth_clients;
  again text;
BEGIN
  SELECT * INTO code FROM waiting_oauth_code(p_code_hash, p_user);
  IF code.code_hash IS NULL THEN
    RETURN (SELECT json_build_object('status', 'oauth-invalid', 'impersonating', false) FROM oauth_codes c WHERE c.code_hash = p_code_hash);
  END IF;
  SELECT * INTO app FROM oauth_clients c WHERE c.id = code.client_id;
  -- The same question for whoever signs in instead.
  again := '/oauth/authorize?response_type=code&code_challenge_method=S256&client_id=' || url_encoded(app.client_id) || '&redirect_uri=' || url_encoded(code.redirect_uri)
    || '&code_challenge=' || code.challenge || '&scope=' || url_encoded(array_to_string(code.scopes, ' ')) || '&resource=' || url_encoded(code.resource) || COALESCE('&state=' || url_encoded(p_state), '');
  RETURN json_build_object('status', 'oauth-consent',
    'client', json_strip_nulls(json_build_object('unverified', NOT app.is_document, 'selfReported', app.shown_name,
      'primary', CASE WHEN app.is_document THEN substring(app.client_id FROM '^https://([^/]+)') ELSE 'Unverified application (' || substring(code.redirect_uri FROM '^[^:]+://[^/?#]*') || ')' END)),
    'scopes', (SELECT json_agg(s.label ORDER BY array_position(code.scopes, s.scope)) FROM oauth_scopes() s WHERE s.scope = ANY (code.scopes)),
    'csrfToken', p_csrf, 'switchAccountUrl', '/logout?redirectTo=' || url_encoded(again),
    'account', (SELECT json_build_object('email', u.email, 'name', d.name) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = p_user));
END $$;

-- What the person's answer does, and the address it goes on to: the agent's own, or that of the second factor. No row: no agent's code.
CREATE FUNCTION answer_oauth(p_code text, p_user text, p_decision text, p_state text, p_issuer text, p_session text) RETURNS TABLE (path text, is_over boolean) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  hash text := encode(sha256(convert_to(p_code, 'UTF8')), 'hex');
  code oauth_codes;
BEGIN
  IF NOT EXISTS (SELECT FROM oauth_codes c WHERE c.code_hash = hash) THEN RETURN; END IF;
  SELECT * INTO code FROM waiting_oauth_code(hash, p_user);
  IF code.code_hash IS NULL THEN RETURN QUERY SELECT NULL::text, true; RETURN; END IF;
  path := CASE WHEN 'read:envvars' = ANY (code.scopes) AND p_decision = 'approve' THEN
    mfa_page(p_user, 'environmentVariables', NULL, p_session, '/account/authorization-code/' || p_code || COALESCE('?state=' || url_encoded(p_state), '')) END;
  IF path IS NOT NULL THEN RETURN QUERY SELECT path, false; RETURN; END IF;
  IF p_decision = 'approve' THEN
    UPDATE oauth_codes c SET approved_at = now() WHERE c.code_hash = hash AND c.approved_at IS NULL;
  ELSE
    DELETE FROM oauth_codes c WHERE c.code_hash = hash AND c.approved_at IS NULL;
  END IF;
  -- Answered in another window meanwhile.
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::text, true; RETURN; END IF;
  RETURN QUERY SELECT code.redirect_uri || CASE WHEN strpos(code.redirect_uri, '?') > 0 THEN '&' ELSE '?' END
    || CASE WHEN p_decision = 'approve' THEN 'code=' || p_code ELSE 'error=access_denied' END || COALESCE('&state=' || url_encoded(p_state), '') || '&iss=' || url_encoded(p_issuer), false;
END $$;

-- The codes and the tokens nobody can use any more, and the applications that registered and never came back.
CREATE FUNCTION sweep_oauth() RETURNS void LANGUAGE sql AS $$
  DELETE FROM oauth_codes WHERE created_at < now() - interval '1 day';
  DELETE FROM oauth_refresh_tokens r USING personal_tokens t WHERE t.id = r.token_id AND (t.revoked_at < now() - interval '1 day' OR t.expires_at < now() - interval '1 day' OR r.expires_at < now() - interval '1 day');
  DELETE FROM oauth_clients c WHERE c.used_at < now() - interval '30 days' AND NOT EXISTS (SELECT FROM personal_tokens t WHERE t.oauth_client_id = c.id) AND NOT EXISTS (SELECT FROM oauth_codes o WHERE o.client_id = c.id)
$$;
