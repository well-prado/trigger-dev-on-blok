-- The keys and branches pages: more keys for an environment beside its root one, the root key's rotation, and branches.
-- A key an environment has beside its root key. Only its hash is kept: it is shown once, when it is made.
CREATE TABLE environment_keys (
  id text PRIMARY KEY DEFAULT 'key_' || replace(CAST(gen_random_uuid() AS text), '-', ''),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  key_hash text NOT NULL UNIQUE,
  last_four text NOT NULL,
  created_by text REFERENCES blok_auth_users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  last_used_ip text,
  allowed_ips text[] NOT NULL DEFAULT '{}' -- ranges like 203.0.113.0/24; none means from anywhere
);
CREATE INDEX environment_keys_by_environment ON environment_keys (environment_id, created_at DESC);

-- A root key that was replaced: it opens the environment until `expires_at`. The row stays after that, because the
-- runs that were going on hold tokens signed with its hash.
CREATE TABLE replaced_root_keys (
  id text PRIMARY KEY DEFAULT 'old_' || replace(CAST(gen_random_uuid() AS text), '-', ''),
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  key_sealed text NOT NULL,
  replaced_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX replaced_root_keys_by_environment ON replaced_root_keys (environment_id, expires_at);

ALTER TABLE environments ADD COLUMN git jsonb, -- where the branch comes from, as the CLI says it
  ADD COLUMN archive_after_days integer CHECK (archive_after_days BETWEEN 1 AND 365), -- of the preview environment: when a branch with no deployment is archived
  ADD COLUMN never_archived text[] NOT NULL DEFAULT '{}';

-- The keys page: `last_four` is the root key's, which is only stored sealed.
CREATE FUNCTION api_keys_page(environment text, show_revoked boolean, last_four text, private_ips boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug, 'branchName', e.branch_name, 'parentEnvironmentId', e.parent_id, 'project', json_build_object('id', e.project_id), 'keyEnvironmentId', root.id),
    'rootKeyDeletable', false, 'canRevokePublicTokens', false, 'quarantinedRootApiKeys', '[]'::json, 'presets', NULL, 'capabilityCatalogue', NULL, 'hasVercelIntegration', false,
    'availableTasks', (SELECT COALESCE(json_agg(t.task ORDER BY t.task), '[]') FROM worker_tasks t WHERE t.worker_id = current_worker(e.id)),
    'rootApiKey', json_build_object('id', root.id, 'name', 'Root API key', 'obfuscated', format('tr_%s_••••••••%s', root.slug, last_four), 'isLegacyFormat', true, 'auditLogCredential', format('root:%s:%s', root.id, last_four)),
    'apiKeys', (
      SELECT COALESCE(json_agg(json_build_object('id', k.id, 'name', k.name, 'description', k.description, 'lastFour', k.last_four, 'lastUsedAt', iso(k.last_used_at), 'lastUsedIp', k.last_used_ip, 'allowedIpRanges', to_json(k.allowed_ips),
        'revokedAt', iso(k.revoked_at), 'expiresAt', iso(k.expires_at), 'quarantineExpiresAt', NULL, 'createdAt', iso(k.created_at),
        'createdBy', (SELECT json_build_object('id', u.id, 'email', u.email, 'name', d.name, 'displayName', d.name) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = k.created_by),
        'access', '{"presetId": null, "label": "Full access", "isCustom": false, "isOrganizationPreset": false, "presetDeleted": false, "fullAccess": true, "usesTaskSelection": false, "drift": [], "narrowsToBuildEnvVars": false, "matchesPreset": false, "readsAllEnvVars": false}'::json,
        'obfuscated', format('tr_%s_sk_••••••••%s', root.slug, k.last_four)) ORDER BY k.created_at DESC), '[]')
      FROM environment_keys k WHERE k.environment_id = root.id AND (show_revoked OR k.revoked_at IS NULL)),
    'canReadApiKeys', true, 'canWriteApiKeys', true, 'rootKeyDeletion', NULL, 'canManagePresets', true, 'isRbacPluginAvailable', false, 'allowPrivateIpRanges', private_ips, 'envVarAvailabilityCliVersion', '4.9.8',
    'showRevoked', show_revoked, 'auditLog', NULL, 'loadedAt', milliseconds(now()))
  FROM environments e JOIN environments root ON root.id = COALESCE(e.parent_id, e.id) WHERE e.id = environment
$$;

-- What was typed as an address or a range of them, or null when it is neither. An IPv4 address in the form of IPv6 is IPv4.
CREATE FUNCTION read_ip_range(said text) RETURNS inet LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  plain text := regexp_replace(said, '^::ffff:(\d{1,3}(\.\d{1,3}){3})(?=/|$)', '\1', 'i');
BEGIN
  -- inet takes what is no whole address, like 10/8, and numbers that some read as octal.
  IF plain !~ '^((0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}|[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*)(/\d{1,3})?$' THEN RETURN NULL; END IF;
  RETURN CAST(plain AS inet);
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END
$$;

-- Whether a caller's address is in one of the ranges. No range lets every address in, and none has one that is not known.
CREATE FUNCTION is_ip_allowed(ranges text[], caller text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT cardinality(ranges) = 0 OR COALESCE((SELECT bool_or(read_ip_range(caller) <<= network(CAST(r AS inet))) FROM unnest(ranges) r), false)
$$;

-- The ranges a person typed, apart by spaces or commas, as they are kept; or what is wrong with the first that can't be one.
-- An address no one on the internet has would let in who calls from inside the network, so it needs `private_ips`.
CREATE FUNCTION read_ip_ranges(said text, private_ips boolean) RETURNS json LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  entry text;
  range inet;
  ranges text[] := '{}';
BEGIN
  FOREACH entry IN ARRAY regexp_split_to_array(COALESCE(said, ''), '[\s,]+') LOOP
    CONTINUE WHEN entry = '';
    range := read_ip_range(entry);
    IF range IS NULL THEN RETURN json_build_object('problem', format('"%s" is not a valid IP address or CIDR range.', entry)); END IF;
    IF network(range) && inet '::ffff:0:0/96' THEN
      RETURN json_build_object('problem', format('"%s" covers IPv4-mapped IPv6 addresses. Enter IPv4 addresses in IPv4 form.', entry));
    END IF;
    IF NOT private_ips AND EXISTS (
      SELECT 1 FROM unnest(ARRAY['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '::/128', '::1/128', 'fc00::/7', 'fe80::/10']) p
      WHERE network(range) && CAST(p AS inet)
    ) THEN
      RETURN json_build_object('problem', format('"%s" includes private or reserved addresses. Use your public IP addresses.', entry));
    END IF;
    IF NOT text(range) = ANY (ranges) THEN ranges := ranges || text(range); END IF;
  END LOOP;
  IF cardinality(ranges) > 50 THEN RETURN json_build_object('problem', 'An API key can have at most 50 IP ranges.'); END IF;
  RETURN json_build_object('ranges', ranges);
END
$$;

-- Makes, copies, revokes or describes a key of an environment, changes where it may be used from, or ends an old root key. `hash` and `last_four` are
-- those of a key made beforehand, which only making and copying take.
CREATE FUNCTION change_api_keys(environment text, asked jsonb, person text, hash text, last_four text, private_ips boolean) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  root text := (SELECT COALESCE(e.parent_id, e.id) FROM environments e WHERE e.id = environment);
  action text := asked ->> 'action';
  label text := btrim(COALESCE(asked ->> 'name', ''));
  note text := NULLIF(btrim(regexp_replace(COALESCE(asked ->> 'description', ''), '\s+', ' ', 'g')), '');
  ends timestamptz;
  ips json;
  k environment_keys;
BEGIN
  IF action IN ('create', 'update-ip-ranges') THEN
    ips := read_ip_ranges(asked ->> 'allowedIpRanges', private_ips);
    IF ips ->> 'problem' IS NOT NULL THEN RETURN ips; END IF;
  END IF;
  IF length(note) > 200 THEN RETURN json_build_object('problem', 'Notes can be at most 200 characters'); END IF;
  IF action = 'create' THEN
    IF length(label) NOT BETWEEN 1 AND 64 THEN RETURN json_build_object('problem', CASE label WHEN '' THEN 'A name is required' ELSE 'Names can be at most 64 characters' END); END IF;
    IF COALESCE(asked ->> 'presetId', 'FULL_ACCESS') <> 'FULL_ACCESS' OR asked ? 'taskScope' THEN RETURN json_build_object('problem', 'API key access presets are not available'); END IF;
    ends := read_date(NULLIF(asked ->> 'expiresAt', ''));
    IF ends <= now() OR (ends IS NULL AND COALESCE(asked ->> 'expiresAt', '') <> '') THEN RETURN json_build_object('problem', 'Expiration must be in the future'); END IF;
    INSERT INTO environment_keys (environment_id, name, description, key_hash, last_four, created_by, expires_at, allowed_ips)
    VALUES (root, label, note, hash, last_four, person, ends, ARRAY(SELECT json_array_elements_text(ips -> 'ranges')));
    RETURN json_build_object('said', format('Created %s API key', label), 'name', label);
  END IF;
  IF action = 'revoke-previous-root-key' THEN
    UPDATE replaced_root_keys r SET expires_at = now() WHERE r.id = asked ->> 'revokedApiKeyId' AND r.environment_id = root AND r.expires_at > now();
    RETURN CASE WHEN FOUND THEN json_build_object('said', 'Previous secret key revoked') ELSE json_build_object('problem', 'That key had already stopped working') END;
  END IF;
  IF action NOT IN ('duplicate', 'revoke', 'update-description', 'update-ip-ranges') THEN RETURN json_build_object('problem', 'API key access presets are not available'); END IF;
  SELECT * INTO k FROM environment_keys x WHERE x.id = asked ->> 'apiKeyId' AND x.environment_id = root FOR UPDATE;
  IF action = 'duplicate' THEN
    IF k.id IS NULL OR k.revoked_at IS NOT NULL OR k.expires_at <= now() THEN
      RETURN json_build_object('problem', CASE WHEN k.id IS NULL THEN 'API key not found or already revoked' ELSE format('This key %s, so it can''t be duplicated.', CASE WHEN k.revoked_at IS NULL THEN 'has expired' ELSE 'was revoked' END) END);
    END IF;
    label := rtrim(left(k.name, 57)) || ' (copy)';
    -- The copy lives as many whole days as the first one did, from today, up to a midnight in UTC.
    ends := date_trunc('day', now(), 'UTC') + make_interval(days => 1 + CAST(floor(extract(epoch FROM k.expires_at - k.created_at) / 86400) AS integer));
    INSERT INTO environment_keys (environment_id, name, description, key_hash, last_four, created_by, expires_at, allowed_ips) VALUES (root, label, k.description, hash, last_four, person, ends, k.allowed_ips);
    RETURN json_build_object('said', format('Created %s API key', label), 'name', label);
  END IF;
  IF k.id IS NULL OR k.revoked_at IS NOT NULL THEN RETURN json_build_object('problem', 'API key not found or already revoked'); END IF;
  UPDATE environment_keys x SET revoked_at = CASE action WHEN 'revoke' THEN now() END, description = CASE action WHEN 'update-description' THEN note ELSE x.description END,
    allowed_ips = CASE action WHEN 'update-ip-ranges' THEN ARRAY(SELECT json_array_elements_text(ips -> 'ranges')) ELSE x.allowed_ips END WHERE x.id = k.id;
  RETURN json_build_object('said', CASE action WHEN 'revoke' THEN 'API key revoked' WHEN 'update-ip-ranges' THEN 'Allowed IP addresses updated' ELSE 'API key note ' || CASE WHEN note IS NULL THEN 'removed' ELSE 'updated' END END);
END
$$;

-- Gives an environment a new root key. The old one goes on for a day, unless it is to end now with every older one.
CREATE FUNCTION replace_root_key(environment text, hash text, sealed text, at_once boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  e environments;
BEGIN
  SELECT * INTO e FROM environments x WHERE x.id = environment FOR UPDATE;
  INSERT INTO replaced_root_keys (environment_id, key_hash, key_sealed, expires_at) VALUES (e.id, e.api_key_hash, e.api_key_sealed, now() + interval '1 day');
  IF at_once THEN UPDATE replaced_root_keys r SET expires_at = now() WHERE r.environment_id = e.id AND r.expires_at > now(); END IF;
  UPDATE environments x SET api_key_hash = hash, api_key_sealed = sealed WHERE x.id = e.id;
  RETURN format('API keys regenerated for %s environment', environment_title(e));
END
$$;

-- When a preview branch goes: some days after its last deployment, or after it was made.
CREATE FUNCTION branch_archiving(b environments, days integer, excluded text[]) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('status', CASE WHEN b.branch_name = ANY (excluded) THEN 'protected' WHEN a.going THEN 'inProgress' WHEN a.goes_at <= now() THEN 'ready' ELSE 'scheduled' END, 'archiveAt', iso(a.goes_at))
  FROM (SELECT COALESCE(bool_or(d.ended_at IS NULL), false) AS going, COALESCE(max(d.created_at), b.created_at) + make_interval(days => days) AS goes_at FROM deployments d WHERE d.environment_id = b.id) a
$$;

-- The branches of a preview environment or of a person's development one, 25 to a page.
CREATE FUNCTION branches_page(environment text, wanted text, person text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  WITH root AS (
    SELECT r.* FROM environments e JOIN environments r ON r.project_id = e.project_id AND r.type = wanted AND r.parent_id IS NULL AND r.archived_at IS NULL
    WHERE e.id = environment AND (wanted <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members m WHERE m.id = r.member_id AND m.user_id = person)) LIMIT 1
  ), q AS (
    SELECT COALESCE(asked ->> 'search', '') AS search, COALESCE(asked ->> 'showArchived' = 'true', false) AS archived, CASE WHEN asked ->> 'page' ~ '^[1-9]\d{0,6}$' THEN CAST(asked ->> 'page' AS integer) ELSE 1 END AS page
  ), every AS (
    SELECT b FROM environments b, root WHERE b.parent_id = root.id OR (b.id = root.id AND wanted = 'DEVELOPMENT')
  ), found AS (
    SELECT b FROM every, q WHERE (q.archived OR (b).archived_at IS NULL) AND ((b).branch_name IS NULL OR strpos(lower((b).branch_name), lower(q.search)) > 0)
  ), shown AS (
    SELECT b FROM found ORDER BY (b).branch_name OFFSET (SELECT (q.page - 1) * 25 FROM q) LIMIT 25
  )
  SELECT json_build_object(
    'branchableEnvironment', (SELECT json_build_object('id', r.id, 'previewAutoArchiveAfterDays', r.archive_after_days, 'previewAutoArchiveExcludedBranches', r.never_archived) FROM root r),
    'autoArchiveAvailable', wanted = 'PREVIEW', 'currentPage', q.page, 'totalPages', (SELECT CAST(ceil(count(*) / 25.0) AS integer) FROM found), 'hasBranches', EXISTS (SELECT 1 FROM every),
    'branches', (SELECT COALESCE(json_agg(json_build_object('id', (s.b).id, 'slug', (s.b).slug, 'branchName', COALESCE((s.b).branch_name, 'default'), 'parentEnvironmentId', (s.b).parent_id, 'type', wanted,
        'archivedAt', iso((s.b).archived_at), 'createdAt', iso((s.b).created_at), 'updatedAt', iso(COALESCE((s.b).archived_at, (s.b).created_at)), 'git', git_links((s.b).git),
        'lastDeploymentAt', CASE WHEN wanted = 'PREVIEW' THEN (SELECT iso(max(d.created_at)) FROM deployments d WHERE d.environment_id = (s.b).id) END,
        'autoArchive', CASE WHEN root.archive_after_days IS NOT NULL THEN branch_archiving(s.b, root.archive_after_days, root.never_archived) END,
        'lastActivity', iso((s.b).worker_seen_at), 'isConnected', CASE WHEN wanted = 'DEVELOPMENT' THEN COALESCE((s.b).worker_seen_at > now() - interval '1 minute', false) END)
        ORDER BY CASE WHEN wanted = 'DEVELOPMENT' THEN COALESCE((s.b).worker_seen_at, (s.b).created_at) END DESC NULLS LAST, (s.b).branch_name), '[]') FROM shown s, root),
    'hasFilters', q.archived OR q.search <> '', 'limits', json_build_object('used', (SELECT count(*) FROM every WHERE (b).archived_at IS NULL), 'limit', 100000000, 'isAtLimit', false),
    'canPurchaseBranches', false, 'extraBranches', 0, 'branchPricing', NULL, 'maxBranchQuota', 0, 'planBranchLimit', 0, 'canManageBranches', true, 'canManageBilling', true)
  FROM q
$$;

-- The name git gives a branch, without where the reference comes from; null when it is no branch.
CREATE FUNCTION git_branch(said text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN said ~ '^refs/(heads|remotes|tags|pull|merge|release)/' THEN regexp_replace(said, '^refs/[a-z]+/', '') WHEN said !~ '^refs/' THEN NULLIF(said, '') END
$$;

-- Why a name can't be that of a branch, or null when it can.
CREATE FUNCTION branch_refusal(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN name IS NULL THEN 'Branch name has an invalid format'
    WHEN name ~ '[[:cntrl:] ~^:?*[\\]' OR name ~ '^/|/$|//|\.\.|@\{|\.lock$' OR length(name) > 255 THEN 'Invalid branch name, contains disallowed character sequences' END
$$;

-- Makes a branch of a project's preview environment, or of a person's development one, with a root key of its own that
-- nobody is shown. One that is there already is returned with `existed`, and takes the new git data unless only a new one
-- was asked for.
CREATE FUNCTION create_branch(project text, person text, wanted text, said text, git_data jsonb, hash text, sealed text, only_new boolean DEFAULT false) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  root environments;
  branch environments;
  name text := git_branch(btrim(said));
  short text;
BEGIN
  IF branch_refusal(name) IS NOT NULL THEN RETURN json_build_object('problem', branch_refusal(name)); END IF;
  SELECT r.* INTO root FROM environments r WHERE r.project_id = project AND r.type = wanted AND r.parent_id IS NULL AND r.archived_at IS NULL
    AND (wanted <> 'DEVELOPMENT' OR EXISTS (SELECT 1 FROM organization_members m WHERE m.id = r.member_id AND m.user_id = person)) FOR UPDATE;
  IF root.id IS NULL THEN
    RETURN json_build_object('problem', CASE wanted WHEN 'DEVELOPMENT' THEN 'Error: No default dev runtime environment setup.' ELSE 'You don''t have preview branches setup. Go to the dashboard to enable them.' END);
  END IF;
  UPDATE environments b SET git = CASE WHEN only_new THEN b.git ELSE COALESCE(git_data, b.git) END WHERE b.parent_id = root.id AND b.branch_name = name AND b.archived_at IS NULL RETURNING * INTO branch;
  IF branch.id IS NOT NULL THEN RETURN json_build_object('existed', true, 'name', name, 'id', branch.id, 'path', environment_path(branch.id)); END IF;
  -- Two names can shorten to one address, like a/b and a-b: the second one gets some letters of its own.
  short := left(root.slug || '-' || btrim(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), '-'), 60);
  IF EXISTS (SELECT 1 FROM environments x WHERE x.project_id = project AND x.slug = short AND x.member_id IS NOT DISTINCT FROM root.member_id) THEN short := short || '-' || left(md5(name), 6); END IF;
  INSERT INTO environments (id, organization_id, project_id, member_id, parent_id, slug, type, branch_name, api_key_hash, api_key_sealed, max_concurrency, git)
  VALUES (root.id || '_' || left(replace(CAST(gen_random_uuid() AS text), '-', ''), 12), root.organization_id, project, root.member_id, root.id, short, root.type, name, hash, sealed, root.max_concurrency, git_data)
  RETURNING * INTO branch;
  RETURN json_build_object('existed', false, 'name', name, 'id', branch.id, 'path', environment_path(branch.id));
END
$$;

-- Puts a branch away. Its history stays, and its name and address are free again.
CREATE FUNCTION archive_branch(environment text) RETURNS environments LANGUAGE sql AS $$
  UPDATE environments SET archived_at = now(), slug = slug || '-' || left(md5(id || clock_timestamp()), 6) WHERE id = environment AND parent_id IS NOT NULL AND archived_at IS NULL RETURNING *
$$;

-- Sets when branches are archived by themselves or, asked only to look, counts what a choice would do.
CREATE FUNCTION change_archiving(asked jsonb, person text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  root environments;
  days integer := CASE WHEN asked ->> 'enabled' = 'on' THEN CASE WHEN asked ->> 'days' ~ '^\d{1,3}$' THEN CAST(asked ->> 'days' AS integer) ELSE 0 END END;
  excluded text[] := ARRAY(SELECT btrim(n) FROM regexp_split_to_table(COALESCE(asked ->> 'excludedBranches', ''), '\n') WITH ORDINALITY x (n, place) WHERE btrim(n) <> '' GROUP BY btrim(n) ORDER BY min(place));
BEGIN
  IF COALESCE(days, 1) NOT BETWEEN 1 AND 365 OR cardinality(excluded) > 100 OR EXISTS (SELECT 1 FROM unnest(excluded) n WHERE branch_refusal(n) IS NOT NULL) THEN
    RETURN json_build_object('ok', false, 'error', 'Enter 1–365 days and up to 100 valid branch names.');
  END IF;
  SELECT e.* INTO root FROM environments e WHERE e.id = asked ->> 'environmentId' AND e.type = 'PREVIEW' AND e.parent_id IS NULL AND is_of_person(e.id, person);
  IF root.id IS NULL THEN RETURN json_build_object('ok', false, 'error', 'Preview environment not found'); END IF;
  IF asked ->> 'intent' = 'save' THEN UPDATE environments SET archive_after_days = days, never_archived = excluded WHERE id = root.id; END IF;
  RETURN (
    SELECT json_build_object('ok', true, 'saved', asked ->> 'intent' = 'save', 'count', count(*) FILTER (WHERE s = 'ready'), 'scheduled', count(*) FILTER (WHERE s = 'scheduled'), 'inProgress', count(*) FILTER (WHERE s = 'inProgress'),
      'protectedBranches', COALESCE(json_agg(b.branch_name ORDER BY b.branch_name) FILTER (WHERE s = 'protected'), '[]'), 'partial', false,
      'policyKey', format('{"days":%s,"excludedBranches":%s}', COALESCE(CAST(days AS text), 'null'), to_json(excluded)))
    FROM environments b CROSS JOIN LATERAL (SELECT branch_archiving(b, days, excluded) ->> 'status' AS s) s
    WHERE asked ->> 'intent' <> 'save' AND days IS NOT NULL AND b.parent_id = root.id AND b.archived_at IS NULL);
END
$$;
