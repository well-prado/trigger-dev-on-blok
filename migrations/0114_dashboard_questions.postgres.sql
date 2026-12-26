-- The questions people asked on the query page, for its history, and what the pages of dashboards change.
CREATE TABLE dashboard_questions (
  id text PRIMARY KEY DEFAULT new_id(''),
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  -- Null when the question looked at more.
  project_id text REFERENCES projects (id) ON DELETE CASCADE,
  environment_id text REFERENCES environments (id) ON DELETE CASCADE,
  person_id text,
  query text NOT NULL,
  scope text NOT NULL,
  period text,
  since timestamptz,
  until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX dashboard_questions_newest ON dashboard_questions (organization_id, created_at DESC);

-- Keeps a question a person asked, once when they ask the same again.
CREATE FUNCTION keep_question(environment text, person text, asked jsonb) RETURNS text LANGUAGE sql AS $$
  WITH now AS (
    SELECT e.*, asked ->> 'query' AS query, COALESCE(asked ->> 'scope', 'environment') AS scope, read_date(NULLIF(asked ->> 'from', '')) AS since, read_date(NULLIF(asked ->> 'to', '')) AS until,
      CASE WHEN COALESCE(NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL OR asked ->> 'period' <> '' THEN COALESCE(NULLIF(asked ->> 'period', ''), '7d') END AS period
    FROM environments e WHERE e.id = environment
  ), last AS (
    SELECT q.* FROM now n JOIN dashboard_questions q ON q.organization_id = n.organization_id AND q.person_id = person ORDER BY q.created_at DESC LIMIT 1
  ), kept AS (
    INSERT INTO dashboard_questions (organization_id, project_id, environment_id, person_id, query, scope, period, since, until)
    SELECT organization_id, CASE WHEN scope <> 'organization' THEN project_id END, CASE WHEN scope = 'environment' THEN id END, person, query, scope, period, since, until FROM now n
    WHERE NOT EXISTS (SELECT 1 FROM last l WHERE (l.query, l.scope, l.period, l.since, l.until) IS NOT DISTINCT FROM (n.query, n.scope, n.period, n.since, n.until))
    RETURNING id
  )
  SELECT COALESCE((SELECT id FROM kept), (SELECT id FROM last))
$$;

CREATE FUNCTION question_history(organization text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', id, 'query', query, 'scope', scope, 'createdAt', iso(created_at), 'userName', (SELECT name FROM dashboard_people WHERE user_id = person_id), 'title', NULL,
    'filterPeriod', period, 'filterFrom', iso(since), 'filterTo', iso(until)) ORDER BY created_at DESC), '[]')
  FROM (SELECT * FROM dashboard_questions WHERE organization_id = organization ORDER BY created_at DESC LIMIT 20) q
$$;

-- One change to the widgets of a dashboard, as its page asks for it. `checked` is the widget an addition or a change makes, whole.
CREATE FUNCTION change_dashboard_widgets(organization text, dashboard text, asked jsonb, checked jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  what text := asked ->> 'action';
  wanted text := asked ->> 'widgetId';
  before jsonb := (SELECT d.widgets FROM query_dashboards d WHERE d.id = dashboard AND d.organization_id = organization FOR UPDATE);
  one jsonb := (SELECT w FROM jsonb_array_elements(before) w WHERE w ->> 'id' = wanted);
  made jsonb;
  after jsonb;
  done json;
BEGIN
  IF before IS NULL THEN RETURN json_build_object('problem', 'not_found', 'message', 'Dashboard not found'); END IF;
  IF what IN ('update', 'rename', 'duplicate') AND one IS NULL THEN RETURN json_build_object('problem', 'not_found', 'message', 'Widget not found'); END IF;
  made := CASE what WHEN 'add' THEN checked || jsonb_build_object('id', COALESCE(NULLIF(wanted, ''), checked ->> 'id')) WHEN 'duplicate' THEN one || jsonb_build_object('id', COALESCE(NULLIF(asked ->> 'newId', ''), right(new_id(''), 8)), 'title', (one ->> 'title') || ' (Copy)',
    'position', (one -> 'position') || jsonb_build_object('x', 0, 'y', (SELECT max(CAST(w -> 'position' ->> 'y' AS integer) + CAST(w -> 'position' ->> 'h' AS integer)) FROM jsonb_array_elements(before) w))) END;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(before) w WHERE w ->> 'id' = made ->> 'id') THEN
    RETURN json_build_object('problem', 'conflict', 'message', format('A widget with id "%s" already exists', made ->> 'id'));
  END IF;
  SELECT COALESCE(jsonb_agg(CASE
      WHEN what = 'layout' THEN w || COALESCE((SELECT jsonb_build_object('position', p - ARRAY['i', 'moved', 'static']) FROM jsonb_array_elements(CAST(asked ->> 'layout' AS jsonb)) p WHERE p ->> 'i' = w ->> 'id' LIMIT 1), '{}')
      WHEN w ->> 'id' <> wanted THEN w
      WHEN what = 'rename' THEN w || jsonb_build_object('title', asked -> 'title')
      WHEN what = 'update' THEN w || (checked - 'id' - 'position')
      ELSE w END ORDER BY n), '[]') INTO after
  FROM jsonb_array_elements(before || CASE WHEN made IS NULL THEN '[]' ELSE jsonb_build_array(made) END) WITH ORDINALITY AS all_widgets (w, n) WHERE NOT (what = 'delete' AND w ->> 'id' = wanted);
  done := change_dashboard(organization, dashboard, NULL, NULL, NULL, after, NULL, NULL, NULL);
  IF done ->> 'problem' IS NOT NULL THEN RETURN done; END IF;
  RETURN jsonb_build_object('success', true) || CASE what WHEN 'add' THEN jsonb_build_object('widgetId', made -> 'id') WHEN 'update' THEN jsonb_build_object('updatedTitle', asked -> 'title')
    WHEN 'rename' THEN jsonb_build_object('renamedTitle', asked -> 'title') WHEN 'delete' THEN jsonb_build_object('deletedTitle', COALESCE(one ->> 'title', 'Widget'))
    WHEN 'duplicate' THEN jsonb_build_object('duplicatedTitle', one -> 'title') ELSE '{}' END;
END $$;

-- Deletes a dashboard, and the favorite of the person that led to it; its title, or null when it is not there.
CREATE FUNCTION delete_dashboard(organization text, dashboard text, person text) RETURNS text LANGUAGE sql AS $$
  WITH gone AS (
    DELETE FROM query_dashboards WHERE id = dashboard AND organization_id = organization RETURNING title
  ), cleaned AS (
    UPDATE dashboard_people SET preferences = jsonb_set(preferences, '{sideMenu,favorites}',
      (SELECT COALESCE(jsonb_agg(f ORDER BY n), '[]') FROM jsonb_array_elements(preferences -> 'sideMenu' -> 'favorites') WITH ORDINALITY AS kept (f, n) WHERE strpos(regexp_replace(f ->> 'url', '[?#].*$', '') || '/', '/dashboards/custom/' || dashboard || '/') = 0))
    WHERE user_id = person AND jsonb_typeof(preferences -> 'sideMenu' -> 'favorites') = 'array' AND EXISTS (SELECT 1 FROM gone)
  )
  SELECT title FROM gone
$$;

-- A dashboard as its page draws it.
CREATE FUNCTION dashboard_drawn(d query_dashboards) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('friendlyId', d.id, 'title', d.title, 'widgetCount', jsonb_array_length(d.widgets), 'layout', json_build_object('version', '1',
    'layout', COALESCE(json_agg(jsonb_build_object('i', w -> 'id') || (w -> 'position') ORDER BY n) FILTER (WHERE w IS NOT NULL), '[]'), 'widgets', COALESCE(json_object_agg(w ->> 'id', w - 'id' - 'position') FILTER (WHERE w IS NOT NULL), '{}')))
  FROM (SELECT 1) one LEFT JOIN jsonb_array_elements(d.widgets) WITH ORDINALITY AS all_widgets (w, n) ON true
$$;

-- Around a page: now with the dashboards of the organization, for the side menu.
CREATE OR REPLACE FUNCTION dashboard_shell(person text, org text, project text, env text, origin text, timezone text)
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
      'deploysAwaitCardVerification', false, 'unpaidInvoices', '[]'::json, 'customDashboards', (
        SELECT COALESCE(json_agg(json_build_object('friendlyId', d.id, 'title', d.title, 'widgetCount', jsonb_array_length(d.widgets)) ORDER BY d.created_at DESC, d.id), '[]') FROM query_dashboards d WHERE d.organization_id = here.id),
      'dashboardLimits', json_build_object('used', (SELECT count(*) FROM query_dashboards d WHERE d.organization_id = here.id), 'limit', NULL), 'widgetLimitPerDashboard', NULL,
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
