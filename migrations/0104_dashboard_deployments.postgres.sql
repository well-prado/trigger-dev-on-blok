-- What the deployments pages read and change.

-- Where a commit is on the web: links made from the address of its repository. Null without one.
CREATE FUNCTION git_links(git jsonb) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_build_object('repositoryUrl', r.url, 'branchName', git ->> 'commitRef', 'branchUrl', r.url || '/tree/' || (git ->> 'commitRef'), 'commitUrl', r.url || '/commit/' || (git ->> 'commitSha'),
    'pullRequestUrl', r.url || '/pull/' || (git ->> 'pullRequestNumber'), 'pullRequestNumber', git -> 'pullRequestNumber', 'pullRequestTitle', git ->> 'pullRequestTitle',
    'compareUrl', r.url || '/compare/main...' || (git ->> 'commitRef'), 'shortSha', left(git ->> 'commitSha', 7), 'isDirty', COALESCE(CAST(git ->> 'dirty' AS boolean), false),
    'commitMessage', COALESCE(git ->> 'commitMessage', ''), 'commitAuthor', COALESCE(git ->> 'commitAuthorName', ''), 'provider', git ->> 'provider', 'source', git ->> 'source', 'ghUsername', git ->> 'ghUsername', 'ghUserAvatarUrl', git ->> 'ghUserAvatarUrl')
  FROM (SELECT 'https://' || regexp_replace(regexp_replace(git ->> 'remoteUrl', '^(https?://|ssh://)?([^/@]*@)?([^/:]+)[:/]+(\d+/)?', '\3/'), '(\.git)?/?$', '') AS url) r
  WHERE r.url ~ '^https://[^/]+/.' AND git ->> 'commitRef' <> '' AND git ->> 'commitSha' <> ''
$$;

CREATE FUNCTION is_superseded(d deployments) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT d.status = 'CANCELED' AND COALESCE(d.canceled_reason LIKE 'Superseded by %', false) $$;

CREATE FUNCTION person_shown(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', u.id, 'name', d.name, 'displayName', d.name, 'avatarUrl', NULL) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

-- What the list and the page of a deployment both show.
CREATE FUNCTION deployment_facts(d deployments) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', d.id, 'shortCode', d.short_code, 'version', d.version, 'runtime', COALESCE(w.runtime, d.runtime), 'runtimeVersion', COALESCE(w.runtime_version, d.runtime_version), 'status', d.status,
    'builtAt', iso(COALESCE(d.built_at, w.created_at)), 'deployedAt', CASE WHEN d.status = 'DEPLOYED' THEN iso(d.ended_at) END, 'label', CASE WHEN e.current_worker_id = d.worker_id THEN 'current' END,
    'isBuilt', d.worker_id IS NOT NULL, 'type', 'MANAGED', 'environment', json_build_object('id', e.id, 'type', e.type, 'slug', e.slug), 'deployedBy', person_shown(d.triggered_by), 'externalId', d.external_id,
    'triggeredVia', d.triggered_via, 'git', git_links(CAST(d.git AS jsonb)), 'createdAt', iso(d.created_at), 'vercelDeploymentUrl', NULL)
  FROM environments e LEFT JOIN workers w ON w.id = d.worker_id WHERE e.id = d.environment_id
$$;

-- One page of the deployments of an environment, with the filters of the address; `version` opens the page that version is on.
CREATE FUNCTION deployments_page(e environments, asked jsonb, timezone text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT NULLIF(asked ->> 'version', '') AS version, NULLIF(trim(asked ->> 'search'), '') AS search, asked_list(asked, 'statuses') AS statuses, asked_list(asked, 'branches') AS branches,
      CASE WHEN asked ->> 'day' ~ '^\d{4}-\d\d-\d\d$' THEN CAST(CAST(asked ->> 'day' AS date) AS timestamp) END AS day
  ), found AS (
    SELECT d AS deployment, row_number() OVER (ORDER BY version_order(d.version) DESC) AS place FROM q JOIN deployments d ON d.environment_id = e.id
    WHERE q.version IS NOT NULL OR (q.statuses IS NULL OR CASE WHEN is_superseded(d) THEN 'SUPERSEDED' ELSE d.status END = ANY (q.statuses)) AND (q.branches IS NULL OR d.git ->> 'commitRef' = ANY (q.branches))
      AND (q.search IS NULL OR strpos(lower(d.version), lower(q.search)) > 0) AND (q.day IS NULL OR d.created_at >= q.day AT TIME ZONE timezone AND d.created_at < (q.day + interval '1 day') AT TIME ZONE timezone)
  ), p AS (
    SELECT q.*, COALESCE((SELECT (f.place - 1) / 20 + 1 FROM found f WHERE (f.deployment).version = q.version), CASE WHEN asked ->> 'page' ~ '^\d{1,6}$' THEN GREATEST(CAST(asked ->> 'page' AS integer), 1) END, 1) AS page,
      q.version IS NULL AND (q.statuses IS NOT NULL OR q.branches IS NOT NULL OR q.search IS NOT NULL OR q.day IS NOT NULL) AS filtered FROM q
  ), rows AS (
    SELECT f.place, deployment_facts(f.deployment) || jsonb_build_object('tasksCount', NULLIF((SELECT count(*) FROM worker_tasks t WHERE t.worker_id = (f.deployment).worker_id), 0), 'isCurrent', COALESCE((f.deployment).worker_id = e.current_worker_id, false),
      'isDeployed', (f.deployment).status = 'DEPLOYED', 'isLatest', f.place = 1 AND NOT p.filtered, 'isSuperseded', is_superseded(f.deployment), 'redeploySource', NULL) AS shown
    FROM p JOIN found f ON f.place > (p.page - 1) * 20 AND f.place <= p.page * 20
  )
  SELECT jsonb_build_object('projectId', e.project_id, 'organizationId', e.organization_id, 'environmentId', e.id, 'environmentType', e.type, 'currentPage', p.page, 'totalPages', ceil((SELECT count(*) FROM found) / 20.0),
    'hasAnyDeployments', EXISTS (SELECT 1 FROM deployments d WHERE d.environment_id = e.id), 'hasFilters', p.filtered,
    'currentDeployment', (SELECT json_build_object('version', d.version, 'shortCode', d.short_code) FROM deployments d WHERE d.environment_id = e.id AND d.worker_id = e.current_worker_id),
    'hasVercelIntegration', false, 'cliVersionWarning', NULL, 'connectedGithubRepository', NULL, 'environmentGitHubBranch', NULL,
    'deployments', COALESCE((SELECT jsonb_agg(shown ORDER BY place) FROM rows), '[]'), 'selectedDeployment', (SELECT shown FROM rows WHERE shown ->> 'version' = p.version),
    'canDeployNow', false, 'deployNowEnabled', false, 'githubConnectAvailable', false, 'isPlatformConfigured', false, 'showGitHubOnboarding', false, 'onboardingDetails', NULL, 'atomicVercelUrl', NULL,
    'skewProtection', CASE WHEN e.type <> 'DEVELOPMENT' THEN json_build_object('thresholdVersion', (SELECT t.version FROM skew_thresholds t WHERE t.environment_id = e.id AND t.task = ''),
      'taskThresholds', COALESCE((SELECT json_agg(json_build_object('task', t.task, 'version', t.version) ORDER BY t.task) FROM skew_thresholds t WHERE t.environment_id = e.id AND t.task <> ''), '[]')) END,
    'canWriteDeployments', true, 'redeployCutoff', iso(now() - interval '7 days'), 'autoReloadPollIntervalMs', 5000, 'timeZone', timezone)
  FROM p
$$;

-- What a version holds, as lists.
CREATE FUNCTION version_contents(worker text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'tasks', COALESCE((SELECT jsonb_agg(jsonb_build_object('slug', t.task, 'filePath', t.file_path, 'triggerSource', trigger_source(t.trigger_source), 'queue', t.queue, 'machine', t.machine, 'maxDurationSeconds', t.max_duration_seconds, 'maxAttempts', t.retry -> 'maxAttempts') ORDER BY t.task)
      FROM worker_tasks t WHERE t.worker_id = worker), '[]'),
    'queues', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', q.queue, 'concurrencyLimit', (SELECT u.concurrency_limit FROM queues u JOIN workers w ON w.environment_id = u.environment_id WHERE w.id = worker AND u.name = q.queue), 'tasks', q.tasks) ORDER BY q.queue)
      FROM (SELECT t.queue, json_agg(t.task ORDER BY t.task) AS tasks FROM worker_tasks t WHERE t.worker_id = worker GROUP BY 1) q), '[]'),
    'concurrencyLimits', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', substr(l.name, 7), 'concurrencyLimit', (SELECT COALESCE(u.total_limit, u.concurrency_limit) FROM queues u JOIN workers w ON w.environment_id = u.environment_id WHERE w.id = worker AND u.name = l.name), 'tasks', l.tasks) ORDER BY l.name)
      FROM (SELECT g ->> 'queue' AS name, json_agg(t.task ORDER BY t.task) AS tasks FROM worker_tasks t CROSS JOIN LATERAL jsonb_array_elements(t.limits) g WHERE t.worker_id = worker AND g ->> 'queue' LIKE 'limit/%' AND g ->> 'queue' NOT LIKE 'limit/task/%' GROUP BY 1) l), '[]'),
    'schedules', COALESCE((SELECT jsonb_agg(jsonb_build_object('taskId', t.task, 'cron', t.schedule ->> 'cron', 'timezone', COALESCE(t.schedule ->> 'timezone', 'UTC')) ORDER BY t.task) FROM worker_tasks t WHERE t.worker_id = worker AND t.schedule ->> 'cron' IS NOT NULL), '[]'),
    'webhookEndpoints', '[]'::json)
$$;

CREATE FUNCTION version_counts(contents jsonb) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_build_object('tasks', count(*), 'scheduled', count(*) FILTER (WHERE t ->> 'triggerSource' = 'SCHEDULED'), 'agents', count(*) FILTER (WHERE t ->> 'triggerSource' = 'AGENT'), 'webhookTasks', 0,
    'queues', jsonb_array_length(contents -> 'queues'), 'concurrencyLimits', jsonb_array_length(contents -> 'concurrencyLimits'), 'declaredSchedules', jsonb_array_length(contents -> 'schedules'),
    'webhookEndpoints', 0, 'webhookSubscribers', 0, 'machinePresets', count(DISTINCT t ->> 'machine'), 'files', 0) FROM jsonb_array_elements(contents -> 'tasks') t
$$;

-- A list with what was added since the version before, then what is gone. `key` names one: a name, or an index for a task's schedule.
CREATE FUNCTION with_changes(here jsonb, before jsonb, keys text[]) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_agg(c.item || jsonb_build_object('change', c.change) ORDER BY c.part, c.place), '[]') FROM (
    SELECT 1 AS part, h.place, h.item, CASE WHEN before IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(before) b WHERE NOT EXISTS (SELECT 1 FROM unnest(keys) k WHERE b -> k IS DISTINCT FROM h.item -> k)) THEN 'added' END AS change
    FROM jsonb_array_elements(here) WITH ORDINALITY h (item, place)
    UNION ALL
    SELECT 2, b.place, b.item, 'removed' FROM jsonb_array_elements(before) WITH ORDINALITY b (item, place)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(here) h WHERE NOT EXISTS (SELECT 1 FROM unnest(keys) k WHERE h -> k IS DISTINCT FROM b.item -> k))
  ) c
$$;

-- The time a version's chart covers: from its deployment, a week at most.
CREATE FUNCTION version_window(d deployments, OUT since timestamptz, OUT until timestamptz) LANGUAGE sql STABLE AS $$
  SELECT s.since, s.since + LEAST(GREATEST(now() - s.since, interval '1 minute'), interval '7 days') FROM (SELECT CASE WHEN d.status = 'DEPLOYED' THEN d.ended_at ELSE d.created_at END AS since) s
$$;

-- What a version holds against the one deployed before it.
CREATE FUNCTION version_overview(d deployments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('windowMs', milliseconds(w.until) - milliseconds(w.since),
    'previous', CASE WHEN b.id IS NOT NULL THEN json_build_object('version', b.version, 'shortCode', b.short_code, 'counts', version_counts(b.contents)) END, 'counts', version_counts(h.contents),
    'resources', jsonb_build_object('tasks', with_changes(h.contents -> 'tasks', b.contents -> 'tasks', '{slug}'), 'queues', with_changes(h.contents -> 'queues', b.contents -> 'queues', '{name}'),
      'concurrencyLimits', with_changes(h.contents -> 'concurrencyLimits', b.contents -> 'concurrencyLimits', '{name}'), 'schedules', with_changes(h.contents -> 'schedules', b.contents -> 'schedules', '{taskId,cron}'), 'webhookEndpoints', '[]'::json,
      'machines', (SELECT COALESCE(json_agg(json_build_object('name', m.name, 'tasks', m.tasks) ORDER BY m.tasks DESC, m.name NULLS FIRST), '[]') FROM (SELECT t.machine AS name, count(*) AS tasks FROM worker_tasks t WHERE t.worker_id = d.worker_id GROUP BY 1) m)),
    'tasks', (SELECT COALESCE(json_agg(json_build_object('slug', t -> 'slug', 'filePath', t -> 'filePath', 'triggerSource', t -> 'triggerSource', 'added', b.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b.contents -> 'tasks') o WHERE o -> 'slug' = t -> 'slug'))), '[]')
      FROM jsonb_array_elements(h.contents -> 'tasks') t))
  FROM (SELECT version_contents(d.worker_id) AS contents) h CROSS JOIN LATERAL version_window(d) w
  LEFT JOIN LATERAL (SELECT o.id, o.version, o.short_code, version_contents(o.worker_id) AS contents FROM deployments o WHERE o.environment_id = d.environment_id AND o.status = 'DEPLOYED' AND o.created_at < d.created_at ORDER BY o.created_at DESC LIMIT 1) b ON true
  WHERE d.worker_id IS NOT NULL
$$;

-- The runs of a version over the time its chart covers; those queued before it was deployed count in the first bar.
CREATE FUNCTION version_chart(d deployments) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT zero_filled_chart(v.since, v.until, v.step, ARRAY(SELECT ROW(chart_bar(GREATEST(r.created_at, v.since), v.step), run_status_group(r), count(*))::charted_runs FROM runs r
    WHERE r.environment_id = d.environment_id AND r.worker_id = d.worker_id AND r.created_at >= v.since - interval '1 day' AND r.created_at < v.until GROUP BY chart_bar(GREATEST(r.created_at, v.since), v.step), run_status_group(r)))
  FROM (SELECT w.*, chart_step(w.since, w.until, 48, 96) AS step FROM version_window(d) w) v
$$;

-- The page of a deployment.
CREATE FUNCTION deployment_page(d deployments, asked jsonb, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('deployment', deployment_facts(d) || jsonb_build_object('friendlyId', d.id, 'startedAt', CASE WHEN d.status <> 'PENDING' THEN iso(d.created_at) END, 'installedAt', NULL,
      'canceledAt', CASE WHEN d.status = 'CANCELED' THEN iso(d.ended_at) END, 'canceledReason', d.canceled_reason, 'failedAt', CASE WHEN d.status IN ('FAILED', 'TIMED_OUT') THEN iso(d.ended_at) END,
      'supersededBy', (SELECT json_build_object('shortCode', n.short_code, 'version', n.version) FROM deployments n WHERE is_superseded(d) AND n.environment_id = d.environment_id AND n.external_id = d.external_id AND n.created_at > d.created_at ORDER BY n.created_at LIMIT 1),
      'tasks', (SELECT json_agg(json_build_object('slug', t.task, 'filePath', t.file_path) ORDER BY t.task) FROM worker_tasks t WHERE t.worker_id = d.worker_id), 'environment', environment_person(e),
      'sdkVersion', w.sdk_version, 'cliVersion', w.cli_version, 'cliVersionWarning', NULL, 'imageReference', d.image_reference, 'imagePlatform', d.image_platform, 'externalBuildData', NULL,
      'projectId', e.project_id, 'organizationId', e.organization_id, 'errorData', d.error, 'redeployOf', NULL, 'droppedBuildArgs', '[]'::json),
    'eventStream', NULL, 'overview', version_overview(d), 'chart', CASE WHEN d.worker_id IS NOT NULL THEN version_chart(d) END,
    'taskActivity', CASE WHEN d.worker_id IS NULL THEN '{"hourly": {}, "running": {}}' ELSE json_build_object('hourly', hourly_runs(e.id, d.worker_id, d.version),
      'running', (SELECT COALESCE(json_object_agg(n.task, n.running), '{}') FROM (SELECT r.task, count(*) AS running FROM runs r WHERE r.environment_id = e.id AND r.worker_id = d.worker_id AND r.status = 'EXECUTING' AND r.finished_at IS NULL GROUP BY 1) n)) END,
    'prompts', '[]'::json, 'runList', CASE WHEN d.worker_id IS NOT NULL THEN runs_page(e.id, jsonb_strip_nulls(jsonb_build_object('versions', d.version, 'from', CAST(span.since AS text), 'to', CAST(span.until AS text),
      'cursor', asked -> 'cursor', 'direction', asked -> 'direction', 'sc', asked -> 'sc')), 25) END,
    'runsWindow', jsonb_strip_nulls(jsonb_build_object('from', span.since, 'to', span.until)), 'canWriteDeployments', true, 'syncSkippedVariables', NULL,
    'currentVersion', (SELECT c.version FROM deployments c WHERE c.environment_id = e.id AND c.worker_id = e.current_worker_id), 'autoReloadPollIntervalMs', 5000)
  FROM environments e LEFT JOIN workers w ON w.id = d.worker_id
  LEFT JOIN LATERAL (SELECT n.ended_at FROM deployments n WHERE d.worker_id IS NOT NULL AND d.worker_id IS DISTINCT FROM e.current_worker_id AND n.environment_id = e.id AND n.created_at > d.created_at AND n.status = 'DEPLOYED' ORDER BY n.created_at LIMIT 1) next ON true
  -- A day around the time the version was the one that ran.
  CROSS JOIN LATERAL (SELECT milliseconds(v.since) - 86400000 AS since, CASE WHEN next.ended_at IS NOT NULL THEN GREATEST(milliseconds(next.ended_at), milliseconds(v.since)) + 86400000 END AS until FROM version_window(d) v) span
  WHERE e.id = d.environment_id
$$;

-- Makes a deployment current from its page, or stops one that is being made. Gives back what to say, or why it did not.
CREATE FUNCTION manage_deployment(environment text, code text, asked text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  d deployments;
  here text := (SELECT w.version FROM environments e JOIN workers w ON w.id = e.current_worker_id WHERE e.id = environment);
  problem text;
  cleared json;
  gone integer;
BEGIN
  SELECT * INTO d FROM deployments WHERE environment_id = environment AND short_code = code;
  IF d.id IS NULL THEN RETURN json_build_object('problem', 'Deployment not found'); END IF;
  IF asked = 'cancel' THEN
    UPDATE deployments SET status = 'CANCELED', canceled_reason = 'Canceled by user' WHERE id = d.id AND ended_at IS NULL;
    RETURN CASE WHEN FOUND THEN json_build_object('said', format('Canceled deployment %s.', d.short_code)) ELSE json_build_object('problem', 'Deployment is already in a final state and cannot be canceled') END;
  ELSIF asked = 'rollback' AND version_order(here) <= version_order(d.version) THEN
    RETURN json_build_object('problem', 'Cannot rollback to a deployment that is newer than the current deployment.');
  END IF;
  problem := promote_deployment(environment, d.version, asked = 'rollback');
  IF problem IS NOT NULL THEN RETURN json_build_object('problem', problem); END IF;
  cleared := clear_skew_thresholds_above(environment, d.version);
  IF asked = 'promote' THEN RETURN json_build_object('said', format('Promoted deployment version %s to current.', d.version)); END IF;
  gone := CASE WHEN cleared ->> 'threshold' IS NOT NULL THEN 1 ELSE 0 END + (SELECT count(*) FROM json_each(cleared -> 'tasks'));
  RETURN json_build_object('said', 'Rolled back deployment' || CASE WHEN cleared IS NULL THEN '' WHEN gone > 1 THEN format('. %s skew protection thresholds were cleared.', gone)
    WHEN cleared ->> 'threshold' IS NOT NULL THEN format('. The skew protection threshold (%s) was cleared.', cleared #>> '{threshold,version}')
    ELSE (SELECT format('. The skew protection threshold for %s (%s) was cleared.', t.key, t.value ->> 'version') FROM json_each(cleared -> 'tasks') t LIMIT 1) END);
END
$$;

-- The time zone of a name, or UTC when there is none.
CREATE FUNCTION known_timezone(name text) RETURNS text LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM now() AT TIME ZONE name;
  RETURN COALESCE(name, 'UTC');
EXCEPTION WHEN invalid_parameter_value THEN RETURN 'UTC';
END
$$;

-- How many deployments were made on each of the last 53 weeks' days, or those of one day.
CREATE FUNCTION deployment_activity(environment text, timezone text, of_day text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN of_day IS NULL THEN json_build_object('timeZone', timezone, 'today', CAST(now() AT TIME ZONE timezone AS date), 'days', COALESCE((
      SELECT json_agg(json_build_object('day', a.day, 'total', a.total, 'deployed', a.total - a.missed, 'failed', a.failed) ORDER BY a.day) FROM (
        SELECT CAST(d.created_at AT TIME ZONE timezone AS date) AS day, count(*) AS total, count(*) FILTER (WHERE d.status <> 'DEPLOYED') AS missed, count(*) FILTER (WHERE d.status IN ('FAILED', 'TIMED_OUT')) AS failed
        FROM deployments d WHERE d.environment_id = environment AND d.created_at >= (CAST(now() AT TIME ZONE timezone AS date) - 370) AT TIME ZONE timezone GROUP BY 1) a), '[]'))
    ELSE json_build_object('day', of_day, 'deployments', COALESCE((
      SELECT json_agg(json_build_object('shortCode', l.short_code, 'version', l.version, 'status', l.status, 'createdAt', iso(l.created_at), 'deployedBy', COALESCE((SELECT p.name FROM dashboard_people p WHERE p.user_id = l.triggered_by), l.git ->> 'commitAuthorName'),
        'commitMessage', l.git ->> 'commitMessage') ORDER BY l.created_at DESC) FROM (
        SELECT * FROM deployments d WHERE d.environment_id = environment AND d.created_at >= CAST(of_day AS timestamp) AT TIME ZONE timezone AND d.created_at < (CAST(of_day AS timestamp) + interval '1 day') AT TIME ZONE timezone ORDER BY d.created_at DESC LIMIT 6) l), '[]')) END
$$;
