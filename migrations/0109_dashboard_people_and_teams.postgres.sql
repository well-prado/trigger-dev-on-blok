-- What a member may do. A self-hosted Trigger.dev leaves roles to a plugin it does not come with, so these are ours:
-- an owner does everything; an admin all but removing the organization and touching owners; a developer works on
-- the projects and leaves the people and the settings alone.
ALTER TABLE organization_members ADD COLUMN rights text NOT NULL DEFAULT 'owner' CHECK (rights IN ('owner', 'admin', 'developer'));
ALTER TABLE organization_invites ADD COLUMN rights text NOT NULL DEFAULT 'developer' CHECK (rights IN ('owner', 'admin', 'developer'));

CREATE FUNCTION rank_of(rights text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT array_position(ARRAY['developer', 'admin', 'owner'], rights) $$;

-- The organization of an address, as one person belongs to it.
CREATE FUNCTION membership(person text, org text) RETURNS organization_members LANGUAGE sql STABLE AS $$
  SELECT m.* FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL WHERE m.user_id = person AND (o.slug = org OR o.id = org)
$$;


-- A person as the pages of teams show them.
CREATE FUNCTION team_person(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', u.id, 'name', d.name, 'email', u.email, 'avatarUrl', d.avatar_url) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

-- The team page and the invite page: the people of an organization, and what the one who looks may do to them.
CREATE FUNCTION team_shown(org text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH me AS (
    SELECT * FROM organization_members WHERE organization_id = org AND user_id = person
  ), members AS (
    SELECT m.*, u.email, d.name FROM organization_members m JOIN blok_auth_users u ON u.id = m.user_id LEFT JOIN dashboard_people d ON d.user_id = m.user_id WHERE m.organization_id = org
  ), roles (id, name, description) AS (
    VALUES ('owner', 'Owner', 'Does everything, and may delete the organization.'),
      ('admin', 'Admin', 'Manages the people, the projects and the settings, but no owner.'),
      ('developer', 'Developer', 'Works on every project, without managing people or settings.')
  )
  SELECT json_build_object(
    'members', (SELECT json_agg(json_build_object('id', m.id, 'role', m.role, 'user', team_person(m.user_id)) ORDER BY lower(COALESCE(m.name, m.email)), m.email) FROM members m),
    'invites', COALESCE((SELECT json_agg(json_build_object('id', i.id, 'email', i.email, 'updatedAt', iso(i.updated_at), 'inviter', team_person(i.inviter_id)) ORDER BY i.email)
      FROM organization_invites i WHERE i.organization_id = org), '[]'),
    'limits', json_build_object('used', (SELECT count(*) FROM members) + (SELECT count(*) FROM organization_invites WHERE organization_id = org), 'limit', 100000000),
    'canPurchaseSeats', false, 'extraSeats', 0, 'seatPricing', NULL, 'maxSeatQuota', 0, 'planSeatLimit', 0,
    'roles', (SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'description', r.description, 'permissions', '[]'::json, 'isSystem', true) ORDER BY rank_of(r.id) DESC) FROM roles r),
    'assignableRoleIds', COALESCE((SELECT json_agg(r.id ORDER BY rank_of(r.id) DESC) FROM roles r WHERE me.rights <> 'developer' AND rank_of(r.id) <= rank_of(me.rights)), '[]'),
    'offerableRoleIds', COALESCE((SELECT json_agg(r.id ORDER BY rank_of(r.id) DESC) FROM roles r WHERE me.rights <> 'developer' AND rank_of(r.id) <= rank_of(me.rights)), '[]'),
    'memberRoles', (SELECT json_agg(json_build_object('userId', m.user_id, 'role', (SELECT json_build_object('id', r.id, 'name', r.name, 'description', r.description, 'permissions', '[]'::json, 'isSystem', true) FROM roles r WHERE r.id = m.rights))) FROM members m),
    'soleOwnerUserId', (SELECT min(m.user_id) FROM members m WHERE m.rights = 'owner' HAVING count(*) = 1),
    'removableUserIds', (SELECT json_agg(m.user_id) FROM members m WHERE m.user_id = person OR (me.rights <> 'developer' AND rank_of(m.rights) <= rank_of(me.rights))),
    'canInviteMembers', me.rights <> 'developer', 'canManageMembers', me.rights <> 'developer', 'canManageBilling', false, 'manualMembershipAllowed', true, 'auditLog', NULL)
  FROM me
$$;

-- Gives a member another role: never above one's own, never to somebody above, and never the last owner.
CREATE FUNCTION change_role(org text, person text, target text, wanted text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  mine text;
  theirs text;
BEGIN
  PERFORM 1 FROM organizations WHERE id = org FOR UPDATE;
  SELECT rights INTO mine FROM organization_members WHERE organization_id = org AND user_id = person;
  SELECT rights INTO theirs FROM organization_members WHERE organization_id = org AND user_id = target;
  IF COALESCE(mine, 'developer') = 'developer' THEN RETURN 'Unauthorized'; END IF;
  IF theirs IS NULL THEN RETURN 'Not a member of this organization'; END IF;
  IF rank_of(wanted) IS NULL THEN RETURN 'Role not found'; END IF;
  IF greatest(rank_of(theirs), rank_of(wanted)) > rank_of(mine) THEN RETURN 'You can only change roles at or below your own role'; END IF;
  IF theirs = 'owner' AND wanted <> 'owner' AND (SELECT count(*) FROM organization_members WHERE organization_id = org AND rights = 'owner') = 1 THEN
    RETURN 'An organization needs at least one owner';
  END IF;
  UPDATE organization_members SET rights = wanted WHERE organization_id = org AND user_id = target;
  RETURN NULL;
END
$$;

-- Takes a member out, or lets them leave. Their development environments stop working with them: nobody else had their keys.
CREATE FUNCTION remove_member(org text, person text, member text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  mine organization_members;
  target organization_members;
  gone text[];
BEGIN
  PERFORM 1 FROM organizations WHERE id = org FOR UPDATE;
  SELECT * INTO mine FROM organization_members WHERE organization_id = org AND user_id = person;
  SELECT * INTO target FROM organization_members WHERE organization_id = org AND id = member;
  IF target.id IS NULL THEN RETURN json_build_object('problem', 'Member not found'); END IF;
  IF target.user_id <> person AND mine.rights = 'developer' THEN RETURN json_build_object('problem', 'Unauthorized'); END IF;
  IF rank_of(target.rights) > rank_of(mine.rights) THEN RETURN json_build_object('problem', 'You can only remove members at or below your own role'); END IF;
  IF (SELECT count(*) FROM organization_members WHERE organization_id = org) = 1 THEN RETURN json_build_object('problem', 'Cannot remove the last member of an organization'); END IF;
  IF target.rights = 'owner' AND (SELECT count(*) FROM organization_members WHERE organization_id = org AND rights = 'owner') = 1 THEN
    RETURN json_build_object('problem', 'An organization needs at least one owner');
  END IF;
  gone := ARRAY(SELECT id FROM environments WHERE member_id = target.id);
  DELETE FROM environment_keys WHERE environment_id = ANY (gone);
  DELETE FROM replaced_root_keys WHERE environment_id = ANY (gone);
  UPDATE environments SET archived_at = COALESCE(archived_at, now()), slug = slug || '-' || left(md5(id), 8), api_key_hash = 'removed ' || id, api_key_sealed = '' WHERE id = ANY (gone);
  DELETE FROM organization_members WHERE id = target.id;
  RETURN CASE WHEN target.user_id = person THEN json_build_object('said', 'You left the organization', 'goesTo', '/')
    ELSE json_build_object('said', format('Removed %s from team', COALESCE((SELECT name FROM dashboard_people WHERE user_id = target.user_id), 'member')), 'goesTo', (SELECT format('/orgs/%s/settings/team', slug) FROM organizations WHERE id = org)) END;
END
$$;

-- Invites the addresses that are not there yet; the letters to send go in `sent`.
CREATE FUNCTION invite_people(org text, person text, asked json, wanted text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  mine text;
  given text := COALESCE(NULLIF(NULLIF(wanted, ''), '__no_rbac_role__'), 'developer');
  addresses text[];
  members text[];
  waiting text[];
  sent json;
  skipped text;
BEGIN
  PERFORM 1 FROM organizations WHERE id = org FOR UPDATE;
  SELECT rights INTO mine FROM organization_members WHERE organization_id = org AND user_id = person;
  IF COALESCE(mine, 'developer') = 'developer' THEN RETURN json_build_object('problem', 'You don''t have permission to invite members'); END IF;
  IF rank_of(given) IS NULL OR rank_of(given) > rank_of(mine) THEN RETURN json_build_object('problem', 'You can only invite people at or below your own role'); END IF;
  addresses := ARRAY(SELECT lower(btrim(a)) FROM json_array_elements_text(CASE json_typeof(asked) WHEN 'array' THEN asked ELSE json_build_array(asked) END) WITH ORDINALITY x (a, n) WHERE btrim(a) <> '' GROUP BY 1 ORDER BY min(n));
  IF cardinality(addresses) = 0 THEN RETURN json_build_object('problem', 'At least one email is required'); END IF;
  IF cardinality(addresses) > 100 THEN RETURN json_build_object('problem', 'Invite up to 100 people at a time'); END IF;
  IF EXISTS (SELECT 1 FROM unnest(addresses) a WHERE a !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(a) > 254) THEN RETURN json_build_object('problem', 'Invalid email address'); END IF;
  members := ARRAY(SELECT a FROM unnest(addresses) WITH ORDINALITY x (a, n) WHERE EXISTS (SELECT 1 FROM organization_members m JOIN blok_auth_users u ON u.id = m.user_id WHERE m.organization_id = org AND lower(u.email) = a) ORDER BY n);
  waiting := ARRAY(SELECT a FROM unnest(addresses) WITH ORDINALITY x (a, n) WHERE a <> ALL (members) AND EXISTS (SELECT 1 FROM organization_invites i WHERE i.organization_id = org AND lower(i.email) = a) ORDER BY n);
  WITH made AS (
    INSERT INTO organization_invites (id, token, organization_id, email, role, inviter_id, rights)
    SELECT new_id('invite_'), replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), org, a, 'MEMBER', person, given FROM unnest(addresses) a
    WHERE a <> ALL (members)
    ON CONFLICT (organization_id, email) DO NOTHING RETURNING *
  )
  SELECT json_agg(json_build_object('id', id, 'email', email, 'token', token) ORDER BY array_position(addresses, email)) INTO sent FROM made;
  skipped := concat_ws(' and ', CASE WHEN cardinality(members) > 0 THEN format('%s already %s of this organization', cardinality(members), CASE cardinality(members) WHEN 1 THEN 'a member' ELSE 'members' END) END, CASE WHEN cardinality(waiting) > 0 THEN format('%s already invited', cardinality(waiting)) END);
  IF sent IS NULL THEN RETURN json_build_object('problem', format('No invitations sent: %s.', skipped), 'members', members, 'waiting', waiting); END IF;
  RETURN json_build_object('sent', sent, 'members', members, 'waiting', waiting,
    'said', format('%s %s invited%s', json_array_length(sent), CASE json_array_length(sent) WHEN 1 THEN 'member' ELSE 'members' END, CASE WHEN skipped <> '' THEN format('. Skipped %s.', skipped) ELSE '' END));
END
$$;

-- An invite, for a person who may manage the people of its organization.
CREATE FUNCTION managed_invite(invite text, person text) RETURNS SETOF organization_invites LANGUAGE sql STABLE AS $$
  SELECT i.* FROM organization_invites i JOIN organization_members m ON m.organization_id = i.organization_id AND m.user_id = person AND m.rights <> 'developer' AND rank_of(i.rights) <= rank_of(m.rights) WHERE i.id = invite
$$;

CREATE FUNCTION invites_of(person text) RETURNS SETOF organization_invites LANGUAGE sql STABLE AS $$
  SELECT i.* FROM organization_invites i JOIN organizations o ON o.id = i.organization_id AND o.deleted_at IS NULL JOIN blok_auth_users u ON lower(u.email) = lower(i.email) WHERE u.id = person
$$;

CREATE FUNCTION answer_invite(person text, invite text, accepted boolean) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  i organization_invites;
  title text;
BEGIN
  SELECT x.* INTO i FROM invites_of(person) x WHERE x.id = invite;
  IF i.id IS NULL THEN RETURN json_build_object('problem', 'Invite not found'); END IF;
  DELETE FROM organization_invites WHERE id = i.id;
  IF NOT FOUND THEN RETURN json_build_object('problem', 'Invite not found'); END IF;
  SELECT o.title INTO title FROM organizations o WHERE o.id = i.organization_id;
  IF accepted THEN
    INSERT INTO organization_members (id, organization_id, user_id, role, rights) VALUES (new_id('member_'), i.organization_id, person, i.role, i.rights) ON CONFLICT (organization_id, user_id) DO NOTHING;
  END IF;
  RETURN json_build_object('organizationId', i.organization_id, 'said', format(CASE WHEN accepted THEN 'You joined %s' ELSE 'You declined the invite for %s' END, title),
    'goesTo', CASE WHEN EXISTS (SELECT 1 FROM invites_of(person) x WHERE x.id <> i.id) THEN '/invites' ELSE '/' END);
END
$$;

-- Every member has a development environment in every project: the ones that are missing.
CREATE FUNCTION missing_dev_environments(org text) RETURNS TABLE (project_id text, member_id text) LANGUAGE sql STABLE AS $$
  SELECT p.id, m.id FROM projects p JOIN organization_members m ON m.organization_id = p.organization_id
  WHERE p.organization_id = org AND p.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM environments e WHERE e.project_id = p.id AND e.type = 'DEVELOPMENT' AND e.parent_id IS NULL AND e.member_id = m.id)
  ORDER BY p.id, m.id
$$;

-- Renames an organization, changes its picture, or puts it away with its projects.
CREATE FUNCTION change_organization(org text, person text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  o organizations;
  mine text;
  name text := btrim(asked ->> 'organizationName');
  url text := btrim(COALESCE(asked ->> 'url', ''));
  domain text := substring(url FROM '^(?:[a-zA-Z][a-zA-Z0-9+.-]*://)?(?:[^/@\s]*@)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?:[:/?#]|$)');
  was jsonb;
BEGIN
  SELECT * INTO o FROM organizations WHERE id = org AND deleted_at IS NULL FOR UPDATE;
  SELECT rights INTO mine FROM organization_members WHERE organization_id = org AND user_id = person;
  IF mine = 'developer' OR (asked ->> 'action' = 'delete' AND mine <> 'owner') THEN
    RETURN json_build_object('problem', json_build_object('message', format('You don''t have permission to %s', CASE asked ->> 'action' WHEN 'rename' THEN 'rename this organization' WHEN 'delete' THEN 'delete this organization' ELSE 'edit this organization''s logo' END)));
  END IF;
  CASE asked ->> 'action'
  WHEN 'rename' THEN
    IF length(COALESCE(name, '')) NOT BETWEEN 3 AND 50 THEN
      RETURN json_build_object('problem', json_build_object('message', 'Invalid name', 'fields', json_build_object('organizationName', CASE WHEN length(name) > 50 THEN 'Organization name must have at most 50 characters' ELSE 'Organization name must have at least 3 characters' END)));
    END IF;
    UPDATE organizations SET title = name WHERE id = org;
    RETURN json_build_object('said', format('Organization renamed to %s', name));
  WHEN 'delete' THEN
    IF asked ->> 'organizationSlug' IS DISTINCT FROM o.slug THEN
      RETURN json_build_object('problem', json_build_object('message', 'Invalid slug', 'fields', json_build_object('organizationSlug', format('The slug must match %s', o.slug))));
    END IF;
    UPDATE projects SET deleted_at = now() WHERE organization_id = org AND deleted_at IS NULL;
    UPDATE organizations SET deleted_at = now() WHERE id = org;
    RETURN json_build_object('said', 'Organization deleted', 'goesTo', '/');
  ELSE
    SELECT avatar INTO was FROM dashboard_organizations WHERE organization_id = org;
    IF asked ->> 'type' = 'image' THEN
      was := jsonb_strip_nulls(jsonb_build_object('type', 'image', 'url', COALESCE('https://www.google.com/s2/favicons?domain=' || domain || '&sz=128', ''), 'lastIconHex', COALESCE(was ->> 'hex', was ->> 'lastIconHex')));
      UPDATE organizations SET company_url = url WHERE id = org;
    ELSIF asked ->> 'type' IN ('letters', 'icon') AND asked ->> 'hex' ~ '^#[0-9a-fA-F]{3,8}$' AND (asked ->> 'type' = 'letters' OR asked ->> 'name' ~ '^[a-z0-9-]{1,60}$') THEN
      was := jsonb_strip_nulls(jsonb_build_object('type', asked ->> 'type', 'hex', asked ->> 'hex', 'name', CASE asked ->> 'type' WHEN 'icon' THEN asked ->> 'name' END));
    ELSE
      RETURN json_build_object('problem', json_build_object('message', 'Invalid logo'));
    END IF;
    INSERT INTO dashboard_organizations (organization_id, avatar) VALUES (org, was) ON CONFLICT (organization_id) DO UPDATE SET avatar = excluded.avatar;
    RETURN json_build_object('said', 'Updated logo');
  END CASE;
END
$$;

CREATE FUNCTION change_project(environment text, person text, asked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  p projects;
  org text;
  mine text;
  given text := btrim(asked ->> 'projectName');
BEGIN
  SELECT x.* INTO p FROM projects x JOIN environments e ON e.project_id = x.id WHERE e.id = environment AND x.deleted_at IS NULL FOR UPDATE OF x;
  SELECT m.rights, o.slug INTO mine, org FROM organization_members m JOIN organizations o ON o.id = m.organization_id WHERE m.organization_id = p.organization_id AND m.user_id = person;
  IF mine = 'developer' THEN
    RETURN json_build_object('problem', json_build_object('message', format('You don''t have permission to %s this project', asked ->> 'action')));
  END IF;
  IF asked ->> 'action' = 'rename' THEN
    IF length(COALESCE(given, '')) NOT BETWEEN 3 AND 50 THEN
      RETURN json_build_object('problem', json_build_object('message', 'Invalid name', 'formAction', 'rename', 'fields', json_build_object('projectName', CASE WHEN length(given) > 50 THEN 'Project name must have at most 50 characters' ELSE 'Project name must have at least 3 characters' END)));
    END IF;
    UPDATE projects SET name = given WHERE id = p.id;
    RETURN json_build_object('said', format('Project renamed to %s', given));
  END IF;
  IF asked ->> 'projectSlug' IS DISTINCT FROM p.slug THEN
    RETURN json_build_object('problem', json_build_object('message', 'Invalid slug', 'formAction', 'delete', 'fields', json_build_object('projectSlug', format('The slug must match %s', p.slug))));
  END IF;
  UPDATE projects SET deleted_at = now() WHERE id = p.id;
  RETURN json_build_object('said', 'Project deleted', 'goesTo', format('/orgs/%s', org));
END
$$;

-- An address a person wants to change to, until they open the link sent to it.
ALTER TABLE dashboard_people ADD COLUMN pending_email text, ADD COLUMN pending_hash text, ADD COLUMN pending_until timestamptz, ADD COLUMN pending_asked timestamptz[] NOT NULL DEFAULT '{}';
-- Where a CLI login was asked from, for the person who approves it.
ALTER TABLE cli_logins ADD COLUMN requester_ip text;

CREATE OR REPLACE FUNCTION dashboard_user(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'id', u.id, 'email', u.email, 'pendingEmail', d.pending_email, 'authenticationMethod', 'MAGIC_LINK',
    'displayName', NULL, 'name', d.name, 'avatarUrl', d.avatar_url,
    'admin', EXISTS (SELECT 1 FROM admins a WHERE a.user_id = u.id),
    'dashboardPreferences', COALESCE(d.preferences, '{"version": "1", "projects": {}}'),
    'createdAt', iso(u.created_at::timestamptz), 'updatedAt', iso(COALESCE(d.updated_at, u.created_at::timestamptz)),
    'marketingEmails', COALESCE(d.marketing_emails, true),
    'confirmedBasicDetails', d.welcomed_at IS NOT NULL, 'referralSource', d.referral_source, 'onboardingData', d.onboarding,
    'mfaEnabledAt', (SELECT iso(to_timestamp(t.confirmed_at)) FROM blok_auth_totp t WHERE t.user_id = u.id),
    'sessionDuration', COALESCE(d.session_seconds, 31556952),
    'isImpersonating', false, 'isViewingAsUser', false)
  FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

-- Where a person is taken when they open the dashboard: their invites, the environment they were in, or making the first of each.
CREATE FUNCTION home_of(person text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT '/confirm-basic-details' WHERE NOT EXISTS (SELECT 1 FROM dashboard_people WHERE user_id = person AND welcomed_at IS NOT NULL)),
    (SELECT '/invites' FROM invites_of(person) LIMIT 1),
    (SELECT environment_path(e.id) FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person
      LEFT JOIN dashboard_people d ON d.user_id = person CROSS JOIN LATERAL dashboard_best_environment(person, p.id) e
      WHERE p.deleted_at IS NULL ORDER BY p.id = d.preferences ->> 'currentProjectId' DESC NULLS LAST, p.created_at DESC LIMIT 1),
    (SELECT format('/orgs/%s/projects/new', o.slug) FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person WHERE o.deleted_at IS NULL ORDER BY o.created_at DESC LIMIT 1),
    '/orgs/new')
$$;

-- A sign-in of the dashboard, so that it can be ended before its cookie.
CREATE TABLE dashboard_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES blok_auth_users (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX dashboard_sessions_by_person ON dashboard_sessions (user_id);

CREATE FUNCTION tokens_shown(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'personalAccessTokens', COALESCE((SELECT json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'obfuscatedToken', t.token_hint, 'createdAt', iso(t.created_at), 'lastAccessedAt', iso(t.last_used_at), 'expiresAt', iso(t.expires_at),
        'idleTimeoutLabel', CASE WHEN t.idle_timeout_seconds IS NOT NULL THEN (SELECT CASE WHEN n % 365 = 0 THEN (n / 365) || CASE n WHEN 365 THEN ' year' ELSE ' years' END ELSE n || CASE n WHEN 1 THEN ' day' ELSE ' days' END END FROM (SELECT CAST(round(t.idle_timeout_seconds / 86400.0) AS integer) AS n) d) END,
        'isExpired', COALESCE(ends.at < now(), false), 'isExpiringSoon', COALESCE(t.expires_at BETWEEN now() AND now() + interval '7 days', false),
        'mcpClient', NULL, 'blockedIn', '[]'::json, 'boundTo', NULL, 'maxRole', NULL) ORDER BY t.created_at)
      FROM personal_tokens t CROSS JOIN LATERAL (SELECT least(t.expires_at, COALESCE(t.last_used_at, t.created_at) + t.idle_timeout_seconds * interval '1 second') AS at) ends WHERE t.user_id = person AND t.revoked_at IS NULL), '[]'),
    'roles', '[]'::json, 'defaultRoleId', '', 'showMaxRole', false,
    'expiryOptions', '{"options": [{"value": 30, "label": "30 days"}, {"value": 90, "label": "90 days"}, {"value": 365, "label": "1 year"}], "defaultDays": 90, "maxDays": 365}'::json)
$$;

-- What the account page changes of a person. `to` is where to send a confirmation link: an address somebody has already gets
-- none, and the page does not say so.
CREATE FUNCTION change_account(person text, said jsonb, hash text, permitted boolean DEFAULT true) RETURNS TABLE (success boolean, error text, "to" text) LANGUAGE plpgsql AS $$
DECLARE
  d dashboard_people;
  current text := (SELECT lower(email) FROM blok_auth_users WHERE id = person);
  wanted text;
BEGIN
  INSERT INTO dashboard_people (user_id) VALUES (person) ON CONFLICT DO NOTHING;
  SELECT * INTO d FROM dashboard_people WHERE user_id = person FOR UPDATE;
  CASE said ->> 'action'
  WHEN 'update-theme', 'update-contrast', 'update-icon-contrast', 'update-underline-links', 'update-system-theme' THEN NULL;
  WHEN 'update-name' THEN
    wanted := btrim(COALESCE(said ->> 'name', ''));
    error := CASE WHEN length(wanted) < 2 THEN 'Your name must be at least 2 characters long' WHEN length(wanted) > 50 THEN 'Your name must be 50 characters or fewer' END;
    IF error IS NULL THEN UPDATE dashboard_people SET name = wanted, updated_at = now() WHERE user_id = person; END IF;
  WHEN 'update-marketing-emails' THEN
    IF said ->> 'marketingEmails' IN ('true', 'false') THEN
      UPDATE dashboard_people SET marketing_emails = CAST(said ->> 'marketingEmails' AS boolean), updated_at = now() WHERE user_id = person;
    ELSE
      error := 'That preference isn''t valid.';
    END IF;
  WHEN 'cancel-email-change' THEN
    UPDATE dashboard_people SET pending_email = NULL, pending_hash = NULL, pending_until = NULL WHERE user_id = person;
  WHEN 'update-email', 'resend-email-change' THEN
    wanted := CASE said ->> 'action' WHEN 'update-email' THEN lower(btrim(COALESCE(said ->> 'email', ''))) ELSE d.pending_email END;
    d.pending_asked := ARRAY(SELECT a FROM unnest(d.pending_asked) a WHERE a > now() - interval '1 hour');
    error := CASE WHEN wanted IS NULL THEN 'There''s no email change waiting to be confirmed.' WHEN wanted !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(wanted) > 254 THEN 'Please enter a valid email address'
      WHEN NOT permitted AND said ->> 'action' = 'update-email' THEN 'This email address isn''t allowed to sign in on this instance.' WHEN wanted = current THEN 'That''s already your email address.' WHEN cardinality(d.pending_asked) >= 5 THEN 'Too many confirmation emails sent. Please try again later.' END;
    IF error IS NULL THEN
      UPDATE dashboard_people SET pending_email = wanted, pending_hash = hash, pending_until = now() + interval '1 hour', pending_asked = d.pending_asked || now() WHERE user_id = person;
      "to" := (SELECT wanted WHERE NOT EXISTS (SELECT 1 FROM blok_auth_users u WHERE lower(u.email) = wanted));
    END IF;
  ELSE error := 'Unknown action';
  END CASE;
  success := error IS NULL;
  RETURN NEXT;
END
$$;
