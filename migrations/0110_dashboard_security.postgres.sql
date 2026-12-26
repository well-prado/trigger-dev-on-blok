-- What an organization asks of its people's second factor: that everyone has one, and that a code was given lately before
-- some actions.
CREATE TABLE organization_security (
  organization_id text PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  mfa_required boolean NOT NULL DEFAULT false,
  code_before text[] NOT NULL DEFAULT '{}' CHECK (code_before <@ ARRAY['environmentVariables', 'accessTokens', 'organizationSecurity']),
  minutes integer NOT NULL DEFAULT 5 CHECK (minutes IN (5, 15, 30, 60))
);
-- When this sign-in last gave a code of the second factor.
ALTER TABLE dashboard_sessions ADD COLUMN code_given_at timestamptz;

CREATE FUNCTION has_mfa(person text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM blok_auth_totp t WHERE t.user_id = person AND t.confirmed_at IS NOT NULL)
$$;

-- The organization that asks a person for a second factor, if one does.
CREATE FUNCTION asks_for_mfa(person text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT o.title FROM organization_members m JOIN organization_security s ON s.organization_id = m.organization_id AND s.mfa_required JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
  WHERE m.user_id = person ORDER BY o.created_at LIMIT 1
$$;

-- Whether a person can do nothing before they set their second factor up.
CREATE FUNCTION is_locked_out(person text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT asks_for_mfa(person) IS NOT NULL AND NOT has_mfa(person)
$$;

-- What must come first: 'setup' or 'verify', or null when the action may go on. Without an organization, the shortest time
-- of all of the person's counts.
CREATE FUNCTION mfa_before(person text, action text, org text, token text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN s.minutes IS NULL THEN NULL WHEN NOT has_mfa(person) THEN 'setup'
    WHEN EXISTS (SELECT FROM dashboard_sessions d WHERE d.user_id = person AND d.token_hash = encode(sha256(convert_to(COALESCE(token, ''), 'UTF8')), 'hex') AND d.code_given_at > now() - make_interval(mins => s.minutes)) THEN NULL
    ELSE 'verify' END
  FROM (SELECT min(s.minutes) AS minutes FROM organization_members m JOIN organization_security s ON s.organization_id = m.organization_id JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
    WHERE m.user_id = person AND (org IS NULL OR m.organization_id = org) AND action = ANY (s.code_before)) s
$$;

-- Where a person must go first, with the way back; null when they may go on.
CREATE FUNCTION mfa_page(person text, action text, org text, token text, back text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN is_locked_out(person) THEN '/mfa/setup?redirectTo=' || url_encoded(back)
    WHEN b.first = 'setup' THEN '/mfa/needed' WHEN b.first = 'verify' THEN '/mfa/verify?redirectTo=' || url_encoded(back) END
  FROM (SELECT CASE WHEN action IS NOT NULL THEN mfa_before(person, action, org, token) END AS first) b
$$;

-- An address of this app to go on to; home for anything else.
CREATE FUNCTION page_of_ours(said text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN said ~ '^/([^/\\\s][^\s\\]*)?$' THEN said ELSE '/' END $$;

CREATE FUNCTION change_security(org text, person text, token text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  s organization_security;
  wanted boolean := asked ->> 'enabled' = 'true';
  touched text := asked ->> 'stepUpAction';
  guard text;
BEGIN
  IF (SELECT rights FROM organization_members WHERE organization_id = org AND user_id = person) IS DISTINCT FROM 'owner' THEN
    RETURN json_build_object('toast', json_build_object('type', 'error', 'message', 'Only an owner can change these settings.'));
  END IF;
  INSERT INTO organization_security (organization_id) VALUES (org) ON CONFLICT DO NOTHING;
  SELECT * INTO s FROM organization_security WHERE organization_id = org FOR UPDATE;
  -- A check is only turned off, and its time only changed, by who has just passed it.
  guard := CASE asked ->> 'intent' WHEN 'setStepUpAction' THEN CASE WHEN NOT wanted THEN touched END WHEN 'setWindow' THEN s.code_before[1] END;
  IF guard = ANY (s.code_before) AND mfa_before(person, guard, org, token) IS NOT NULL THEN
    RETURN json_build_object('redirectTo', mfa_page(person, guard, org, token, (SELECT format('/orgs/%s/settings/security', slug) FROM organizations WHERE id = org)));
  END IF;
  CASE asked ->> 'intent'
  WHEN 'setRequired' THEN
    IF wanted AND NOT has_mfa(person) THEN
      RETURN json_build_object('toast', json_build_object('type', 'error', 'message', 'Turn on multi-factor authentication for your own account first.'));
    END IF;
    UPDATE organization_security SET mfa_required = wanted WHERE organization_id = org;
  WHEN 'setStepUpAction' THEN
    UPDATE organization_security SET code_before = array_remove(code_before, touched) || CASE WHEN wanted THEN ARRAY[touched] ELSE '{}' END WHERE organization_id = org;
  ELSE
    UPDATE organization_security SET minutes = CAST(asked ->> 'minutes' AS integer) WHERE organization_id = org;
  END CASE;
  RETURN json_build_object('toast', json_build_object('type', 'success', 'message', 'Saved.'));
END
$$;
