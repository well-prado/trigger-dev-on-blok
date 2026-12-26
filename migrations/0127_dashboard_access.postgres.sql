-- The page where an organization says what agents may do in it through the MCP server: whether they may come in at all, whose
-- agent may not, and which tools they run without asking their person. `tools` is what `queries/dashboard/access-tools.sql` answers.
CREATE FUNCTION access_page(org text, person text, tools json, cursor_at text) RETURNS json LANGUAGE plpgsql STABLE AS $$
DECLARE
  -- Fifty to a page, after the person and the application of the last one.
  after_user text := split_part(cursor_at, ':', 1);
  after_family text := substr(cursor_at, length(split_part(cursor_at, ':', 1)) + 2);
  shown json;
  next_at text;
BEGIN
  WITH live AS (
    SELECT t.user_id, c.family, min(t.created_at) AS since, (array_agg(c.id ORDER BY t.created_at DESC, c.id))[1] AS client
    FROM organization_members m JOIN personal_tokens t ON t.user_id = m.user_id JOIN oauth_clients c ON c.id = t.oauth_client_id
    WHERE m.organization_id = org AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
    GROUP BY t.user_id, c.family
  ), pairs AS (
    SELECT l.user_id, l.family FROM live l UNION SELECT b.user_id, b.family FROM mcp_blocks b WHERE b.organization_id = org
  ), listed AS (
    SELECT p.user_id, p.family, l.since, b.id AS block, c.id AS client, c.name, m.user_id IS NOT NULL AS member, row_number() OVER (ORDER BY p.user_id, p.family) AS place
    FROM pairs p
    LEFT JOIN live l ON l.user_id = p.user_id AND l.family = p.family
    LEFT JOIN mcp_blocks b ON b.organization_id = org AND b.user_id = p.user_id AND b.family = p.family
    LEFT JOIN organization_members m ON m.organization_id = org AND m.user_id = p.user_id
    CROSS JOIN LATERAL (SELECT o.id, o.name FROM oauth_clients o WHERE o.family = p.family ORDER BY o.id = l.client DESC NULLS LAST, o.id LIMIT 1) c
    WHERE cursor_at IS NULL OR (p.user_id, p.family) > (after_user, after_family)
    ORDER BY p.user_id, p.family LIMIT 51
  )
  SELECT COALESCE(json_agg(json_build_object(
      'userId', l.user_id, 'isMember', l.member,
      'userName', CASE WHEN l.member THEN (SELECT d.name FROM dashboard_people d WHERE d.user_id = l.user_id) END,
      'userEmail', CASE WHEN l.member THEN (SELECT u.email FROM blok_auth_users u WHERE u.id = l.user_id) END,
      'oauthClientId', l.client, 'clientDisplayName', NULL, 'clientSelfReportedName', l.name, 'firstConnectedAt', iso(l.since),
      'block', CASE WHEN l.block IS NOT NULL THEN json_build_object('id', l.block, 'scope', 'CONNECTION') END) ORDER BY l.place) FILTER (WHERE l.place <= 50), '[]'),
    CASE WHEN count(*) > 50 THEN max(l.user_id || ':' || l.family) FILTER (WHERE l.place = 50) END
  INTO shown, next_at FROM listed l;

  RETURN json_build_object(
    'mcpAccess', (SELECT json_build_object('allowMcp', COALESCE(p.allow_mcp, true), 'revision', COALESCE(iso(p.changed_at), ''), 'connections', shown, 'nextCursor', next_at)
      FROM (SELECT) one LEFT JOIN mcp_policies p ON p.organization_id = org),
    'areas', (SELECT json_agg(json_build_object('area', a.area, 'areaLabel', a.label, 'tools', a.tools) ORDER BY a.place) FROM (
      SELECT t.said ->> 'area' AS area, t.said ->> 'areaLabel' AS label, min(t.place) AS place, json_agg(json_build_object(
          'name', t.said ->> 'name', 'title', t.said ->> 'title', 'area', t.said ->> 'area', 'areaLabel', t.said ->> 'areaLabel',
          'mode', CASE WHEN p.skips THEN 'skip' ELSE 'ask' END, 'changedAt', iso(p.changed_at), 'revision', COALESCE(iso(p.changed_at), ''),
          -- A name only while they are still a member.
          'changedBy', (SELECT person_name(m.user_id) FROM organization_members m WHERE m.organization_id = org AND m.user_id = p.changed_by)) ORDER BY t.place) AS tools
      FROM json_array_elements(tools) WITH ORDINALITY t (said, place) LEFT JOIN mcp_tool_policies p ON p.organization_id = org AND p.tool = t.said ->> 'name'
      GROUP BY 1, 2) a),
    'readOnly', (SELECT m.rights FROM organization_members m WHERE m.organization_id = org AND m.user_id = person) IS DISTINCT FROM 'owner');
END $$;

-- What a button of that page does. A change names the revision that the page showed, so that nobody undoes what somebody else has
-- just done. `state` is DONE, REFUSED with why, LEADS to where the person must go first, or INVALID for what the page never sends.
CREATE FUNCTION change_access(org text, person text, session_token text, said jsonb, tools jsonb) RETURNS TABLE (state text, note text) LANGUAGE plpgsql AS $$
DECLARE
  conflict text := 'This setting was changed by someone else. Reload and try again.';
  wanted text := COALESCE(said ->> 'to', '');
  seen_at text := said ->> 'revision';
  leads text;
  touched text[];
  seen jsonb;
  client_family text;
BEGIN
  IF (SELECT m.rights FROM organization_members m WHERE m.organization_id = org AND m.user_id = person) IS DISTINCT FROM 'owner' THEN
    RETURN QUERY SELECT 'REFUSED', 'Only an owner can change these settings.'; RETURN;
  END IF;
  -- One change of an organization at a time.
  PERFORM FROM organizations o WHERE o.id = org FOR UPDATE;
  leads := mfa_page(person, 'organizationSecurity', org, session_token, (SELECT format('/orgs/%s/settings/access', o.slug) FROM organizations o WHERE o.id = org));
  IF leads IS NOT NULL THEN
    RETURN QUERY SELECT 'LEADS', leads; RETURN;
  END IF;

  CASE said ->> 'intent'
  WHEN 'setToolConfirmation', 'setAreaConfirmation' THEN
    IF said ->> 'intent' = 'setToolConfirmation' THEN
      touched := ARRAY(SELECT t ->> 'name' FROM jsonb_array_elements(tools) t WHERE t ->> 'name' = said ->> 'tool');
      seen := CASE WHEN said ->> 'from' <> wanted AND seen_at IS NOT NULL THEN jsonb_build_object(said ->> 'tool', seen_at) END;
    ELSE
      touched := ARRAY(SELECT t ->> 'name' FROM jsonb_array_elements(tools) t WHERE t ->> 'area' = said ->> 'area');
      seen := CASE WHEN is_json(said ->> 'revisions') THEN CAST(said ->> 'revisions' AS jsonb) END;
    END IF;
    IF touched = '{}' OR wanted NOT IN ('ask', 'skip') OR COALESCE(jsonb_typeof(seen), '') <> 'object' THEN
      RETURN QUERY SELECT 'INVALID', CAST(NULL AS text); RETURN;
    ELSIF EXISTS (SELECT FROM unnest(touched) t (name) LEFT JOIN mcp_tool_policies p ON p.organization_id = org AND p.tool = t.name
        WHERE seen ->> t.name IS DISTINCT FROM COALESCE(iso(p.changed_at), '')) THEN
      RETURN QUERY SELECT 'REFUSED', conflict; RETURN;
    END IF;
    INSERT INTO mcp_tool_policies AS p (organization_id, tool, skips, changed_by)
    SELECT org, t.name, wanted = 'skip', person FROM unnest(touched) t (name) LEFT JOIN mcp_tool_policies k ON k.organization_id = org AND k.tool = t.name
    WHERE COALESCE(k.skips, false) <> (wanted = 'skip')
    ON CONFLICT (organization_id, tool) DO UPDATE SET skips = EXCLUDED.skips, changed_by = EXCLUDED.changed_by, changed_at = greatest(EXCLUDED.changed_at, p.changed_at + interval '1 millisecond');
  WHEN 'setMcpSwitch' THEN
    IF COALESCE(said ->> 'name', '') <> 'allowMcp' OR COALESCE(said ->> 'enabled', '') NOT IN ('true', 'false') OR seen_at IS NULL THEN
      RETURN QUERY SELECT 'INVALID', CAST(NULL AS text); RETURN;
    ELSIF seen_at <> COALESCE((SELECT iso(p.changed_at) FROM mcp_policies p WHERE p.organization_id = org), '') THEN
      RETURN QUERY SELECT 'REFUSED', conflict; RETURN;
    END IF;
    INSERT INTO mcp_policies AS p (organization_id, allow_mcp, changed_by) VALUES (org, said ->> 'enabled' = 'true', person)
    ON CONFLICT (organization_id) DO UPDATE SET allow_mcp = EXCLUDED.allow_mcp, changed_by = EXCLUDED.changed_by, changed_at = greatest(EXCLUDED.changed_at, p.changed_at + interval '1 millisecond');
  WHEN 'blockConnection' THEN
    IF COALESCE(said ->> 'oauthClientId', '') = '' OR COALESCE(said ->> 'userId', '') = '' THEN
      RETURN QUERY SELECT 'INVALID', CAST(NULL AS text); RETURN;
    END IF;
    client_family := (SELECT c.family FROM oauth_clients c WHERE c.id = said ->> 'oauthClientId');
    IF NOT EXISTS (SELECT FROM personal_tokens t JOIN oauth_clients c ON c.id = t.oauth_client_id JOIN organization_members m ON m.user_id = t.user_id AND m.organization_id = org
        WHERE c.family = client_family AND t.user_id = said ->> 'userId') THEN
      RETURN QUERY SELECT 'REFUSED', 'This client is not connected in this organization.'; RETURN;
    END IF;
    INSERT INTO mcp_blocks (organization_id, user_id, family, blocked_by) VALUES (org, said ->> 'userId', client_family, person) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'REFUSED', conflict; RETURN;
    END IF;
    RETURN QUERY SELECT 'DONE', 'Blocked.'; RETURN;
  WHEN 'unblock' THEN
    DELETE FROM mcp_blocks b WHERE b.organization_id = org AND b.id = said ->> 'blockId';
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'REFUSED', conflict; RETURN;
    END IF;
    RETURN QUERY SELECT 'DONE', 'Unblocked.'; RETURN;
  ELSE
    RETURN QUERY SELECT 'INVALID', CAST(NULL AS text); RETURN;
  END CASE;
  RETURN QUERY SELECT 'DONE', 'Saved.';
END $$;

-- Of a token that is an agent's sign-in, which application it is and where it was blocked.
CREATE OR REPLACE FUNCTION tokens_shown(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'personalAccessTokens', COALESCE((SELECT json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'obfuscatedToken', t.token_hint, 'createdAt', iso(t.created_at), 'lastAccessedAt', iso(t.last_used_at), 'expiresAt', iso(t.expires_at),
        'idleTimeoutLabel', CASE WHEN t.idle_timeout_seconds IS NOT NULL THEN (SELECT CASE WHEN n % 365 = 0 THEN (n / 365) || CASE n WHEN 365 THEN ' year' ELSE ' years' END ELSE n || CASE n WHEN 1 THEN ' day' ELSE ' days' END END FROM (SELECT CAST(round(t.idle_timeout_seconds / 86400.0) AS integer) AS n) d) END,
        'isExpired', COALESCE(ends.at < now(), false), 'isExpiringSoon', COALESCE(t.expires_at BETWEEN now() AND now() + interval '7 days', false),
        'mcpClient', (SELECT json_build_object('displayName', NULL, 'selfReportedName', c.name, 'kind', CASE WHEN c.is_document THEN 'CIMD' ELSE 'DCR' END, 'name', c.shown_name, 'selfReported', c.shown_name IS NOT NULL) FROM oauth_clients c WHERE c.id = t.oauth_client_id),
        'blockedIn', COALESCE((SELECT json_agg(o.title ORDER BY o.title) FROM oauth_clients c JOIN mcp_blocks b ON b.family = c.family AND b.user_id = person
          JOIN organization_members m ON m.organization_id = b.organization_id AND m.user_id = person JOIN organizations o ON o.id = b.organization_id WHERE c.id = t.oauth_client_id), '[]'),
        'boundTo', NULL, 'maxRole', NULL) ORDER BY t.created_at)
      FROM personal_tokens t CROSS JOIN LATERAL (SELECT least(t.expires_at, COALESCE(t.last_used_at, t.created_at) + t.idle_timeout_seconds * interval '1 second') AS at) ends WHERE t.user_id = person AND t.revoked_at IS NULL), '[]'),
    'roles', '[]'::json, 'defaultRoleId', '', 'showMaxRole', false,
    'expiryOptions', '{"options": [{"value": 30, "label": "30 days"}, {"value": 90, "label": "90 days"}, {"value": 365, "label": "1 year"}], "defaultDays": 90, "maxDays": 365}'::json)
$$;
