-- What the dashboard keeps of its own, and what every one of its pages shows around itself: the person, their
-- organizations and the environment they look at. The shapes are those the original's pages read.
CREATE TABLE dashboard_people (
  user_id text PRIMARY KEY REFERENCES blok_auth_users (id) ON DELETE CASCADE,
  name text,
  avatar_url text,
  marketing_emails boolean NOT NULL DEFAULT true,
  -- They answered who they are, which the dashboard asks once.
  welcomed_at timestamptz,
  referral_source text,
  onboarding jsonb NOT NULL DEFAULT '{}',
  session_seconds integer NOT NULL DEFAULT 31556952,
  -- The theme, the menu and the environment last looked at of each project: the original's DashboardPreferences.
  preferences jsonb NOT NULL DEFAULT '{"version": "1", "projects": {}}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dashboard_organizations (
  organization_id text PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  avatar jsonb NOT NULL
);

CREATE TABLE organization_invites (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN', 'MEMBER')),
  inviter_id text NOT NULL REFERENCES blok_auth_users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, email)
);
CREATE INDEX organization_invites_email ON organization_invites (email);

-- The environment a page is about, when the person may see it: another member's development one is not theirs.
CREATE FUNCTION dashboard_environment(person text, org text, project text, env text) RETURNS SETOF environments
LANGUAGE sql STABLE AS $$
  SELECT e.* FROM environments e
  JOIN projects p ON p.id = e.project_id AND p.slug = project AND p.deleted_at IS NULL
  JOIN organizations o ON o.id = p.organization_id AND o.slug = org AND o.deleted_at IS NULL
  JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person
  WHERE e.slug = env AND (e.type <> 'DEVELOPMENT' OR e.member_id = m.id)
$$;

-- The environment to open when the address names none: the one last looked at, else their development one.
CREATE FUNCTION dashboard_best_environment(person text, project_id text) RETURNS SETOF environments
LANGUAGE sql STABLE AS $$
  SELECT e.* FROM environments e
  JOIN organization_members m ON m.organization_id = e.organization_id AND m.user_id = person
  LEFT JOIN dashboard_people d ON d.user_id = person
  WHERE e.project_id = dashboard_best_environment.project_id AND e.archived_at IS NULL AND (e.type <> 'DEVELOPMENT' OR e.member_id = m.id)
  ORDER BY e.id = d.preferences #>> ARRAY['projects', e.project_id, 'currentEnvironment', 'id'] DESC NULLS LAST,
    e.type = 'DEVELOPMENT' AND e.parent_id IS NULL DESC, e.type = 'PRODUCTION' DESC, e.created_at
  LIMIT 1
$$;

CREATE FUNCTION environment_order(type text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT array_position(ARRAY['DEVELOPMENT', 'STAGING', 'PREVIEW', 'PRODUCTION'], type)
$$;

CREATE FUNCTION dashboard_user(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'id', u.id, 'email', u.email, 'pendingEmail', NULL, 'authenticationMethod', 'MAGIC_LINK',
    'displayName', NULL, 'name', d.name, 'avatarUrl', d.avatar_url,
    'admin', EXISTS (SELECT 1 FROM admins a WHERE a.user_id = u.id),
    'dashboardPreferences', COALESCE(d.preferences, '{"version": "1", "projects": {}}'),
    'createdAt', iso(u.created_at::timestamptz), 'updatedAt', iso(COALESCE(d.updated_at, u.created_at::timestamptz)),
    'marketingEmails', COALESCE(d.marketing_emails, true),
    'confirmedBasicDetails', d.welcomed_at IS NOT NULL, 'referralSource', d.referral_source, 'onboardingData', d.onboarding,
    'mfaEnabledAt', (SELECT iso(to_timestamp(t.confirmed_at / 1000.0)) FROM blok_auth_totp t WHERE t.user_id = u.id),
    'sessionDuration', COALESCE(d.session_seconds, 31556952),
    'isImpersonating', false, 'isViewingAsUser', false)
  FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

-- The data of the original's root route; `person` is null on a page of nobody's, such as the sign-in one.
CREATE FUNCTION dashboard_root(person text, origin text, timezone text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'user', dashboard_user(person), 'isViewingAsUser', false, 'adminDashboardEnabled', false,
    'features', '{"isManagedCloud":false,"hasPrivateConnections":false,"webhooksEnabled":false,"logsAvailable":false,"isMcpServerEnabled":false,"queueMetricsQueryTables":false,"queueMetricsEnabled":false,"alertsConfigured":false}'::json,
    'appEnv', 'production', 'appOrigin', origin, 'apiOrigin', origin, 'dashboardAgentBaseUrl', origin, 'triggerCliTag', '4.9.10', 'timezone', COALESCE(timezone, 'UTC'),
    'showThemeSwitcher', person IS NOT NULL,
    'iconContrast', COALESCE(p.said -> 'iconContrast', 'false'), 'underlineLinks', COALESCE(p.said -> 'underlineLinks', 'false'),
    'themePreference', COALESCE(p.said ->> 'theme', 'dark'),
    'systemThemes', json_build_object('light', COALESCE(p.said ->> 'systemLightTheme', 'light'), 'dark', COALESCE(p.said ->> 'systemDarkTheme', 'dark')),
    'themeContrast', COALESCE(p.said -> 'contrast', '0'))
  FROM (SELECT (SELECT preferences FROM dashboard_people WHERE user_id = person) AS said) p
$$;

CREATE FUNCTION dashboard_organization(o organizations) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'id', o.id, 'slug', o.slug, 'title', o.title,
    'avatar', COALESCE((SELECT d.avatar FROM dashboard_organizations d WHERE d.organization_id = o.id), '{"type": "letters", "hex": "#6366F1"}'),
    'featureFlags', '{"alertsEnabled":false,"oidcEnabled":false,"trustedDeploysEnabled":false,"bufferedTasksEnabled":true,"hasRemoteMcp":false}'::json,
    'supportAccessMode', 'ALLOW',
    'projects', COALESCE((
      SELECT json_agg(json_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'updatedAt', iso(p.created_at), 'externalRef', p.external_ref) ORDER BY p.name)
      FROM projects p WHERE p.organization_id = o.id AND p.deleted_at IS NULL), '[]'))
$$;

CREATE FUNCTION dashboard_environment_shown(e environments) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', e.id, 'type', e.type, 'slug', e.slug, 'paused', e.paused, 'pauseSource', NULL,
    'isBranchableEnvironment', e.type IN ('DEVELOPMENT', 'PREVIEW') AND e.parent_id IS NULL,
    'branchName', e.branch_name, 'parentEnvironmentId', e.parent_id, 'archivedAt', iso(e.archived_at), 'updatedAt', iso(e.created_at),
    'orgMember', (SELECT jsonb_build_object('userId', m.user_id) FROM organization_members m WHERE m.id = e.member_id))
$$;

-- The data of the original's organization and environment routes, with the project of the address or, on a page of the
-- organization, the one last looked at.
CREATE FUNCTION dashboard_shell(person text, org text, project text, env text, origin text, timezone text)
RETURNS TABLE (root json, organization json, environment json, "organizationId" text, "projectId" text, "environmentId" text, moved boolean)
LANGUAGE sql STABLE AS $$
  WITH mine AS (
    SELECT o FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = person WHERE o.deleted_at IS NULL
  ), kept AS (
    SELECT (SELECT preferences FROM dashboard_people WHERE user_id = person) AS said
  ), here AS (
    SELECT (o).id, o FROM mine WHERE (o).slug = org
  ), at_project AS (
    SELECT p.* FROM projects p JOIN here ON here.id = p.organization_id CROSS JOIN kept
    WHERE p.deleted_at IS NULL AND (project IS NULL OR p.slug = project)
    ORDER BY p.id = kept.said ->> 'currentProjectId' DESC NULLS LAST, p.created_at DESC LIMIT 1
  ), at AS (
    SELECT e FROM environments e WHERE e.id = (
      SELECT COALESCE((SELECT id FROM dashboard_environment(person, org, p.slug, env) LIMIT 1),
        CASE WHEN env IS NULL THEN (SELECT id FROM dashboard_best_environment(person, p.id)) END) FROM at_project p)
  )
  SELECT dashboard_root(person, origin, timezone),
    json_build_object(
      'organizations', (SELECT json_agg(dashboard_organization(o) ORDER BY (o).created_at DESC) FROM mine),
      'organization', dashboard_organization(here.o),
      'project', CASE WHEN p.id IS NOT NULL THEN json_build_object(
        'id', p.id, 'slug', p.slug, 'name', p.name, 'externalRef', p.external_ref, 'organizationId', p.organization_id,
        'createdAt', iso(p.created_at), 'updatedAt', iso(p.created_at), 'deletedAt', NULL, 'defaultRuntime', p.default_runtime,
        'version', 'V3', 'engine', 'V2', 'defaultWorkerGroupId', p.default_group_id, 'secretProxyEnabled', false, 'allowedWorkerQueues', '[]'::json,
        'environments', (
          SELECT json_agg(dashboard_environment_shown(e) || CASE WHEN e.type = 'DEVELOPMENT' THEN jsonb_build_object(
              'lastActivity', iso(e.worker_seen_at), 'isConnected', COALESCE(e.worker_seen_at > now() - interval '1 minute', false)) ELSE '{}' END
            ORDER BY environment_order(e.type), COALESCE(e.worker_seen_at, e.created_at) DESC)
          FROM environments e LEFT JOIN organization_members m ON m.id = e.member_id
          WHERE e.project_id = p.id AND (e.type <> 'DEVELOPMENT' OR m.user_id = person))) END,
      'environment', (SELECT dashboard_environment_shown(e) FROM at), 'regions', '[]'::json, 'isImpersonating', false,
      'currentPlan', '{"v3Usage":{"hasExceededFreeTier":false,"usagePercentage":0}}'::json,
      'deploysAwaitCardVerification', false, 'unpaidInvoices', '[]'::json, 'customDashboards', '[]'::json,
      'dashboardLimits', '{"used":0,"limit":1000000000}'::json, 'widgetLimitPerDashboard', 1000000000,
      'canManageBillingLimits', true, 'canManageBilling', true, 'isUsingRbacPlugin', false, 'isUsingSsoPlugin', false,
      'isUsingCouponsPlugin', false, 'isUsingAuditLogPlugin', false, 'hasOrgAdminAccess', false),
    CASE WHEN p.id IS NOT NULL THEN json_build_object(
      'id', p.id, 'externalRef', p.external_ref, 'organization', json_build_object('id', here.id, 'featureFlags', NULL),
      'environments', (SELECT json_agg(json_build_object('id', (e).id, 'type', (e).type, 'slug', (e).slug, 'orgMember', dashboard_environment_shown(e) -> 'orgMember')) FROM at),
      'hasDashboardAgentAccess', false, 'dashboardAgentUnreadWork', 0, 'docsOrigin', 'https://trigger.dev') END,
    here.id, p.id, (SELECT (e).id FROM at),
    p.id IS NOT NULL AND (kept.said ->> 'currentProjectId' IS DISTINCT FROM p.id
      OR kept.said #>> ARRAY['projects', p.id, 'currentEnvironment', 'id'] IS DISTINCT FROM (SELECT (e).id FROM at))
  FROM here CROSS JOIN kept LEFT JOIN at_project p ON true
$$;

CREATE FUNCTION change_preferences(person text, change jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO dashboard_people (user_id, preferences) VALUES (person, '{"version": "1", "projects": {}}' || change)
  ON CONFLICT (user_id) DO UPDATE SET preferences = dashboard_people.preferences || change, updated_at = now()
$$;

-- The next visit without an address opens here.
CREATE FUNCTION remember_environment(person text, project_id text, environment_id text) RETURNS void LANGUAGE sql AS $$
  SELECT change_preferences(person, jsonb_build_object('currentProjectId', project_id, 'projects',
    COALESCE((SELECT preferences -> 'projects' FROM dashboard_people WHERE user_id = person), '{}')
      || jsonb_build_object(project_id, jsonb_build_object('currentEnvironment', jsonb_build_object('id', environment_id)))))
$$;

-- A field of the address that may be there more than once, null when it is not there.
CREATE FUNCTION asked_list(asked jsonb, field text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(asked -> field) = 'array' THEN (SELECT array_agg(t) FROM jsonb_array_elements_text(asked -> field) t)
    WHEN asked ->> field <> '' THEN ARRAY[asked ->> field] END
$$;

-- The time a list is asked for: its last `period`, or `from` and `to`.
CREATE FUNCTION asked_since(asked jsonb, OUT since timestamptz, OUT until timestamptz) LANGUAGE sql STABLE AS $$
  SELECT COALESCE(GREATEST(now() - read_period(NULLIF(NULLIF(asked ->> 'period', 'all'), '')), read_date(NULLIF(asked ->> 'from', ''))), '-infinity'),
    COALESCE(read_date(NULLIF(asked ->> 'to', '')), 'infinity')
$$;

-- The cursors around a page: `found` was read one past its size, `first` and `last` are its edges, newest first.
CREATE FUNCTION cursors(asked jsonb, found bigint, size integer, first text, last text) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN asked ->> 'direction' = 'backward'
    THEN json_build_object('next', last, 'previous', CASE WHEN found > size THEN first END)
    ELSE json_build_object('next', CASE WHEN found > size THEN last END, 'previous', CASE WHEN asked ->> 'cursor' <> '' THEN first END) END
$$;

-- Who a person is to the others: their name, or their address until they gave one.
CREATE FUNCTION person_name(person text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(d.name, u.email) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

CREATE FUNCTION environment_person(e environments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', e.id, 'type', e.type, 'slug', e.slug,
    'userName', (SELECT person_name(m.user_id) FROM organization_members m WHERE m.id = e.member_id))
$$;

-- The names the original keeps a run's status under, which its pages read.
CREATE FUNCTION run_status(r runs) RETURNS text LANGUAGE sql STABLE AS $$ SELECT run_message(r) ->> 'status' $$;

-- The statuses here a filter means: by the original's names, or by those of the API.
CREATE FUNCTION statuses_meant(names text[]) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT array_agg(CASE upper(n) WHEN 'COMPLETED_SUCCESSFULLY' THEN 'COMPLETED' WHEN 'COMPLETED_WITH_ERRORS' THEN 'FAILED' WHEN 'PENDING' THEN 'QUEUED'
    WHEN 'WAITING_TO_RESUME' THEN 'WAITING' WHEN 'RETRYING_AFTER_FAILURE' THEN 'QUEUED' ELSE upper(n) END) FROM unnest(names) n
$$;

CREATE FUNCTION current_version(e environments) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.type = 'DEVELOPMENT' THEN (SELECT w.version FROM workers w WHERE w.environment_id = e.id ORDER BY w.created_at DESC LIMIT 1)
    ELSE (SELECT w.version FROM workers w WHERE w.id = e.current_worker_id) END
$$;

-- The version whose tasks the pages show: the one that runs now.
CREATE FUNCTION current_worker(environment text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.type = 'DEVELOPMENT' THEN (SELECT w.id FROM workers w WHERE w.environment_id = e.id ORDER BY w.created_at DESC LIMIT 1) ELSE e.current_worker_id END
  FROM environments e WHERE e.id = environment
$$;

CREATE FUNCTION trigger_source(source text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE upper(source) WHEN 'SCHEDULE' THEN 'SCHEDULED' ELSE upper(source) END $$;

-- The tasks to filter by: those of the version that runs now, then those only older ones had.
CREATE FUNCTION possible_tasks(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('slug', t.task, 'triggerSource', trigger_source(t.trigger_source), 'isInLatestDeployment', t.latest) ORDER BY t.latest DESC, t.task), '[]') FROM (
    SELECT DISTINCT ON (t.task) t.task, t.trigger_source, t.worker_id = current_worker(environment) AS latest
    FROM worker_tasks t JOIN workers w ON w.id = t.worker_id WHERE w.environment_id = environment ORDER BY t.task, t.worker_id = current_worker(environment) DESC, w.created_at DESC
  ) t
$$;

CREATE FUNCTION queue_shown(name text) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_build_object('name', regexp_replace(name, '^task/', ''), 'type', CASE WHEN name LIKE 'task/%' THEN 'task' ELSE 'custom' END)
$$;

-- A run as the original's lists show it. `with_data` adds what a column over the payload, metadata or output reads.
CREATE FUNCTION run_row(r runs, e environments, with_data boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(r.id, 5), 'number', 1, 'friendlyId', r.id, 'createdAt', iso(r.created_at), 'triggeredAt', iso(r.created_at), 'updatedAt', iso(r.updated_at),
    'startedAt', iso(r.started_at), 'delayUntil', iso(r.delayed_until), 'hasFinished', r.finished_at IS NOT NULL, 'finishedAt', iso(r.finished_at), 'isTest', r.is_test,
    'status', run_status(r), 'version', r.locked_version, 'taskIdentifier', r.task, 'spanId', r.span_id, 'isReplayable', true, 'isCancellable', r.finished_at IS NULL,
    'isPending', r.status IN ('QUEUED', 'PENDING_VERSION'), 'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug), 'idempotencyKey', r.idempotency_key, 'ttl', r.ttl,
    'expiredAt', CASE WHEN r.status = 'EXPIRED' THEN iso(r.finished_at) END, 'costInCents', 0, 'baseCostInCents', 0, 'usageDurationMs', COALESCE(r.duration_ms, 0),
    'tags', ARRAY(SELECT t FROM unnest(r.tags) t ORDER BY t COLLATE "und-x-icu"), 'depth', r.depth, 'rootTaskRunId', substr(r.root_id, 5),
    'metadata', CASE WHEN with_data THEN r.metadata END, 'metadataType', CASE WHEN with_data THEN r.metadata_type END,
    'payload', CASE WHEN with_data THEN r.payload END, 'payloadType', CASE WHEN with_data THEN r.payload_type END,
    'output', CASE WHEN with_data THEN r.output END, 'outputType', CASE WHEN with_data THEN r.output_type END,
    'machinePreset', r.machine, 'queue', queue_shown(r.queue), 'region', COALESCE(r.region, r.environment_id),
    'taskKind', CASE WHEN r.schedule_id IS NOT NULL THEN 'SCHEDULED' WHEN EXISTS (SELECT 1 FROM session_runs s WHERE s.run_id = r.id) THEN 'AGENT' ELSE 'STANDARD' END, 'buffer', NULL,
    'latestReplay', (SELECT json_build_object('friendlyId', p.id, 'status', run_status(p)) FROM runs p
      WHERE p.replayed_from = r.id AND p.environment_id = r.environment_id AND p.created_at > now() - interval '14 days' ORDER BY p.created_at DESC LIMIT 1))
$$;
CREATE INDEX runs_replayed_from ON runs (replayed_from, created_at) WHERE replayed_from IS NOT NULL;

-- The runs the filters of a runs page mean. Asked for by id, runs of any time.
CREATE FUNCTION runs_asked(environment text, asked jsonb) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM (
    SELECT asked_list(asked, 'runId') AS ids, asked_list(asked, 'tasks') AS tasks, statuses_meant(asked_list(asked, 'statuses')) AS statuses, asked_list(asked, 'tags') AS tags,
      asked_list(asked, 'queues') AS queues, asked_list(asked, 'versions') AS versions, asked_list(asked, 'regions') AS regions, asked_list(asked, 'machines') AS machines,
      asked_list(asked, 'sources') AS sources, NULLIF(asked ->> 'batchId', '') AS batch, NULLIF(asked ->> 'scheduleId', '') AS schedule,
      regexp_replace(NULLIF(asked ->> 'errorId', ''), '^error_', '') AS error, asked ->> 'rootOnly' = 'true' AS root_only,
      COALESCE(CASE WHEN asked ->> 'period' = 'all' THEN '-infinity' ELSE now() - read_period(asked ->> 'period') END, read_date(NULLIF(asked ->> 'from', '')),
        CASE WHEN asked_list(asked, 'runId') IS NULL AND NULLIF(asked ->> 'to', '') IS NULL THEN now() - interval '7 days' ELSE '-infinity' END) AS since,
      COALESCE(read_date(NULLIF(asked ->> 'to', '')), 'infinity') AS until
  ) f JOIN runs r ON r.environment_id = environment AND r.created_at BETWEEN f.since AND f.until
  WHERE (f.ids IS NULL OR r.id = ANY (f.ids)) AND (f.tasks IS NULL OR r.task = ANY (f.tasks)) AND (f.statuses IS NULL OR r.status = ANY (f.statuses))
    AND (f.tags IS NULL OR r.tags && f.tags) AND (f.queues IS NULL OR r.queue = ANY (f.queues)) AND (f.versions IS NULL OR r.locked_version = ANY (f.versions))
    AND (f.regions IS NULL OR COALESCE(r.region, r.environment_id) = ANY (f.regions)) AND (f.machines IS NULL OR r.machine = ANY (f.machines))
    AND (f.batch IS NULL OR r.batch_id = f.batch) AND (f.schedule IS NULL OR r.schedule_id = f.schedule) AND (f.error IS NULL OR r.error_fingerprint = f.error)
    AND (NOT COALESCE(f.root_only, false) OR r.root_id IS NULL)
    AND (f.sources IS NULL OR CASE WHEN r.schedule_id IS NOT NULL THEN 'SCHEDULED' WHEN EXISTS (SELECT 1 FROM session_runs s WHERE s.run_id = r.id) THEN 'AGENT' ELSE 'STANDARD' END = ANY (f.sources))
$$;

-- One page of those runs, as the original's run lists read it.
CREATE FUNCTION runs_page(environment text, asked jsonb, size integer) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT COALESCE(asked ->> 'direction' = 'backward', false) AS backward, asked ? 'sc' AS with_data,
      (SELECT ROW(c.created_at, c.id) FROM runs c WHERE c.id = asked ->> 'cursor' AND c.environment_id = environment) AS edge
  ), items AS (
    SELECT r.id, r.created_at, row_number() OVER (ORDER BY CASE WHEN q.backward THEN r.created_at END, CASE WHEN q.backward THEN r.id END, r.created_at DESC, r.id DESC) AS place
    FROM q CROSS JOIN runs_asked(environment, asked) r
    WHERE NULLIF(asked ->> 'cursor', '') IS NULL OR CASE WHEN q.backward THEN ROW(r.created_at, r.id) > q.edge ELSE ROW(r.created_at, r.id) < q.edge END
    ORDER BY place LIMIT size + 1
  ), page AS (
    SELECT * FROM items WHERE place <= size
  )
  SELECT json_build_object(
    'runs', COALESCE((SELECT json_agg(run_row(r, e, with_data) ORDER BY r.created_at DESC, r.id DESC) FROM page JOIN runs r USING (id) JOIN environments e ON e.id = r.environment_id), '[]'),
    'pagination', cursors(asked, (SELECT count(*) FROM items), size, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1), (SELECT id FROM page ORDER BY created_at, id LIMIT 1)),
    'possibleTasks', possible_tasks(environment), 'bulkActions', '[]'::json,
    'filters', json_build_object('tasks', COALESCE(asked_list(asked, 'tasks'), '{}'), 'versions', COALESCE(asked_list(asked, 'versions'), '{}'),
      'statuses', COALESCE(asked_list(asked, 'statuses'), '{}'), 'bufferKeys', '[]'::json,
      'from', iso(read_date(NULLIF(asked ->> 'from', ''))), 'to', iso(read_date(NULLIF(asked ->> 'to', ''))),
      'period', COALESCE(NULLIF(asked ->> 'period', ''), CASE WHEN COALESCE(NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL THEN '7d' END),
      'isDefaultPeriod', COALESCE(NULLIF(asked ->> 'period', ''), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL),
    'hasFilters', EXISTS (SELECT 1 FROM jsonb_each_text(asked) f WHERE f.value <> '' AND f.value <> '[]' AND (f.key = ANY (
      '{tasks,versions,statuses,bulkId,scheduleId,tags,batchId,runId,queues,regions,machines,errorId,sources,period,from,to}') OR f.key = 'rootOnly' AND f.value = 'true')),
    'hasAnyRuns', EXISTS (SELECT 1 FROM runs r WHERE r.environment_id = environment))
  FROM q
$$;
