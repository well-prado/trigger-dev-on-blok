-- What the pages of errors, alerts, sessions, regions and limits show, and what they change.

-- The window a page of errors looks at: what was asked, or the last `usual` up to now.
CREATE FUNCTION errors_window(asked jsonb, usual interval, OUT since timestamptz, OUT until timestamptz, OUT is_default boolean) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN d.said THEN CASE WHEN s.since = '-infinity' THEN now() - usual ELSE s.since END ELSE now() - usual END, LEAST(s.until, now()), NOT d.said
  FROM asked_since(asked) s CROSS JOIN (SELECT COALESCE(NULLIF(asked ->> 'period', ''), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NOT NULL AS said) d
$$;

-- One page of the errors of an environment, and how often each happened along the window.
CREATE FUNCTION errors_shown(environment text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  WITH w AS (
    SELECT GREATEST(since, now() - interval '30 days') AS since, until, is_default, since < now() - interval '30 days' - interval '1 minute' AS clamped FROM errors_window(asked, '1 day')
  ), s AS (
    SELECT w.*, CASE WHEN until - since <= interval '2 hours' THEN 60 WHEN until - since <= interval '2 days' THEN 3600 WHEN until - since <= interval '14 days' THEN 86400 ELSE 604800 END AS step FROM w
  ), listed AS MATERIALIZED (
    SELECT error_groups_page(environment, json_build_object('page[size]', '25', 'filter[taskIdentifier]', array_to_string(asked_list(asked, 'tasks'), ','),
      'filter[version]', array_to_string(asked_list(asked, 'versions'), ','), 'filter[status]', lower(array_to_string(asked_list(asked, 'status'), ',')),
      'filter[search]', COALESCE(asked ->> 'search', ''), 'filter[from]', iso(s.since), 'filter[to]', iso(s.until),
      CASE WHEN asked ->> 'direction' = 'backward' THEN 'page[before]' ELSE 'page[after]' END, COALESCE(asked ->> 'cursor', ''))) AS page FROM s
  ), shown AS (
    SELECT g, place FROM listed CROSS JOIN LATERAL json_array_elements(page -> 'data') WITH ORDINALITY g (g, place)
  ), bars AS (
    SELECT to_timestamp(b) AS bar FROM s CROSS JOIN LATERAL generate_series(CAST(floor(extract(epoch FROM since) / step) AS bigint) * step, CAST(floor(extract(epoch FROM until)) AS bigint), step) b
  ), counted AS (
    SELECT r.error_fingerprint AS fingerprint, date_bin(s.step * interval '1 second', r.finished_at, 'epoch') AS bar, count(*) AS count
    FROM s JOIN runs r ON r.environment_id = environment AND r.error_fingerprint IS NOT NULL AND r.finished_at >= s.since AND r.finished_at <= s.until
    WHERE r.error_fingerprint IN (SELECT g ->> 'fingerprint' FROM shown) GROUP BY 1, 2
  )
  SELECT json_build_object(
    'data', json_build_object(
      'errorGroups', COALESCE((SELECT json_agg(json_build_object('errorType', g -> 'errorType', 'errorMessage', g -> 'errorMessage', 'fingerprint', g -> 'fingerprint', 'taskIdentifier', g -> 'taskIdentifier',
        'firstSeen', g -> 'firstSeen', 'firstSeenKnown', true, 'lastSeen', g -> 'lastSeen', 'count', g -> 'count', 'status', upper(g ->> 'status'), 'resolvedAt', g -> 'resolvedAt', 'ignoredUntil', g -> 'ignoredUntil')
        ORDER BY place) FROM shown), '[]'),
      'pagination', COALESCE(listed.page -> 'pagination', '{}'),
      'filters', json_build_object('tasks', asked_list(asked, 'tasks'), 'versions', asked_list(asked, 'versions'), 'statuses', asked_list(asked, 'status'), 'search', NULLIF(asked ->> 'search', ''),
        'period', json_build_object('period', NULLIF(asked ->> 'period', ''), 'from', iso(s.since), 'to', iso(s.until), 'isDefault', s.is_default), 'from', iso(s.since), 'to', iso(s.until),
        'hasFilters', NOT s.is_default OR COALESCE(asked_list(asked, 'tasks'), asked_list(asked, 'versions'), asked_list(asked, 'status')) IS NOT NULL OR COALESCE(asked ->> 'search', '') <> '',
        'possibleTasks', possible_tasks(environment), 'wasClampedByRetention', s.clamped)),
    'occurrences', json_build_object('data', COALESCE((SELECT json_object_agg(f.fingerprint, f.bars) FROM (
      SELECT k.fingerprint, json_agg(json_build_object('date', iso(b.bar), 'count', COALESCE(c.count, 0)) ORDER BY b.bar) AS bars
      FROM (SELECT DISTINCT g ->> 'fingerprint' AS fingerprint FROM shown) k CROSS JOIN bars b LEFT JOIN counted c ON c.fingerprint = k.fingerprint AND c.bar = b.bar GROUP BY 1) f), '{}')),
    'defaultPeriod', '1d', 'retentionLimitDays', 30)
  FROM listed CROSS JOIN s
$$;

-- An error in full: its state, the runs that failed that way, and how often it happened in each version. Null when nothing failed that way.
CREATE FUNCTION error_shown(environment text, fingerprint text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  WITH found AS (
    SELECT error_group_details(environment, fingerprint) AS g
  ), s AS (
    SELECT since, until, CASE WHEN long <= interval '1 hour' THEN 60 WHEN long <= interval '1 day' THEN 1200 WHEN long <= interval '7 days 1 minute' THEN 7200 WHEN long <= interval '31 days' THEN 43200
      WHEN long <= interval '60 days' THEN 604800 ELSE 2592000 END AS step, asked_list(asked, 'versions') AS versions
    FROM errors_window(asked, '7 days') CROSS JOIN LATERAL (SELECT until - since AS long) l
  ), counted AS (
    SELECT date_bin(s.step * interval '1 second', r.finished_at, 'epoch') AS bar, COALESCE(r.locked_version, 'unknown') AS version, count(*) AS count
    FROM s JOIN runs r ON r.environment_id = environment AND r.error_fingerprint = regexp_replace(fingerprint, '^error_', '') AND r.finished_at BETWEEN s.since AND s.until
    WHERE s.versions IS NULL OR r.locked_version = ANY (s.versions) GROUP BY 1, 2
  ), bars AS (
    SELECT to_timestamp(b) AS bar FROM s CROSS JOIN LATERAL generate_series(CAST(floor(extract(epoch FROM since) / step) AS bigint) * step, CAST(ceil(extract(epoch FROM until)) AS bigint), step) b
  ), listed AS (
    SELECT runs_page(environment, asked - '{period,tasks,statuses,tags,runId}'::text[] || jsonb_build_object('errorId', fingerprint, 'from', iso(s.since), 'to', iso(s.until)), 25) AS page FROM s
  )
  SELECT json_build_object(
    'data', json_build_object(
      'errorGroup', json_build_object('fingerprint', g -> 'fingerprint', 'errorType', g -> 'errorType', 'errorMessage', g -> 'errorMessage', 'taskIdentifier', g -> 'taskIdentifier', 'count', g -> 'count',
        'firstSeen', g -> 'firstSeen', 'lastSeen', g -> 'lastSeen', 'affectedVersions', g -> 'affectedVersions',
        'state', json_build_object('status', upper(g ->> 'status'), 'resolvedAt', g -> 'resolvedAt', 'resolvedInVersion', g -> 'resolvedInVersion', 'resolvedBy', g -> 'resolvedBy',
          'ignoredAt', g -> 'ignoredAt', 'ignoredUntil', g -> 'ignoredUntil', 'ignoredReason', g -> 'ignoredReason', 'ignoredByUserId', g -> 'ignoredByUserId',
          'ignoredByUserDisplayName', person_name(g ->> 'ignoredByUserId'), 'ignoredUntilOccurrenceRate', g -> 'ignoredUntilOccurrenceRate', 'ignoredUntilTotalOccurrences', g -> 'ignoredUntilTotalOccurrences',
          'ignoredAtOccurrenceCount', (SELECT e.ignored_at_count FROM error_groups e WHERE e.environment_id = environment AND e.fingerprint = g ->> 'fingerprint' AND e.task = g ->> 'taskIdentifier'))),
      'runList', CASE WHEN json_array_length(listed.page -> 'runs') > 0 OR asked ->> 'cursor' <> '' THEN listed.page END,
      'filters', json_build_object('from', iso(s.since), 'to', iso(s.until))),
    'activity', json_build_object(
      'data', (SELECT json_agg(CAST(jsonb_build_object('date', iso(b.bar)) || COALESCE((SELECT jsonb_object_agg(c.version, c.count) FROM counted c WHERE c.bar = b.bar), '{}') AS json) ORDER BY b.bar) FROM bars b),
      'versions', COALESCE((SELECT json_agg(v.version ORDER BY version_order(v.version) DESC NULLS LAST) FROM (SELECT DISTINCT version FROM counted) v), '[]')),
    'fingerprint', g -> 'fingerprint', 'canCancelRuns', true, 'canReplayRuns', true)
  FROM found CROSS JOIN s CROSS JOIN listed WHERE g IS NOT NULL
$$;

-- What the panel beside the errors says of who is told of a new one in this kind of environment.
CREATE FUNCTION error_alerts(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('projectRef', p.external_ref, 'projectId', p.id, 'environmentType', e.type,
    'connectToSlackHref', environment_path(e.id) || '/errors/connect-to-slack', 'errorsPath', environment_path(e.id) || '/errors',
    'alertData', json_build_object('emailAlertsEnabled', true,
      'emails', COALESCE(json_agg(json_build_object('id', c.id, 'email', c.address) ORDER BY c.created_at) FILTER (WHERE c.kind = 'email'), '[]'),
      'webhooks', COALESCE(json_agg(json_build_object('id', c.id, 'url', c.address) ORDER BY c.created_at) FILTER (WHERE c.kind = 'webhook'), '[]'),
      'slackChannel', (array_agg(json_build_object('id', c.id, 'channelId', c.address, 'channelName', c.slack_channel_name) ORDER BY c.created_at) FILTER (WHERE c.kind = 'slack'))[1]))
  FROM environments e JOIN projects p ON p.id = e.project_id
  LEFT JOIN alert_channels c ON c.project_id = p.id AND c.enabled AND 'error_group' = ANY (c.alert_types) AND e.type = ANY (c.environment_types)
  WHERE e.id = environment GROUP BY e.id, p.id
$$;

-- What a page needs to list the Slack channels: the status of the workspace, and the channels when Slack told them.
CREATE FUNCTION slack_shown(listed jsonb) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN listed ->> 'listed' = 'READY' THEN json_build_object('status', 'READY', 'channels', COALESCE(NULLIF(listed -> 'channels', 'null'), '[]'), 'integrationId', listed -> 'integrationId')
    ELSE json_build_object('status', COALESCE(listed ->> 'listed', listed ->> 'status')) END
$$;

-- What the form beside the errors asks for, as the channels to save, each under a key of its own.
CREATE FUNCTION asked_error_alerts(environment text, said jsonb) RETURNS TABLE (project text, problem text, channels json) LANGUAGE sql STABLE AS $$
  WITH e AS (
    SELECT * FROM environments WHERE id = environment
  ), emails AS (
    SELECT DISTINCT ON (lower(trim(m))) trim(m) AS address, n FROM unnest(asked_list(said, 'emails')) WITH ORDINALITY m (m, n) WHERE trim(m) <> '' ORDER BY lower(trim(m)), n
  ), hooks AS (
    SELECT DISTINCT ON (trim(m)) trim(m) AS address, n FROM unnest(asked_list(said, 'webhooks')) WITH ORDINALITY m (m, n) WHERE trim(m) <> '' ORDER BY trim(m), n
  ), wanted AS (
    SELECT 1 AS kind, 1 AS n, json_build_object('name', 'Error alert to #' || split_part(said ->> 'slackChannel', '/', 2), 'channel', 'slack', 'key', 'error-slack:' || e.type,
      'channelData', json_build_object('channelId', split_part(said ->> 'slackChannel', '/', 1), 'channelName', split_part(said ->> 'slackChannel', '/', 2), 'integrationId', said ->> 'slackIntegrationId')) AS c
    FROM e WHERE said ->> 'slackIntegrationId' <> '' AND split_part(said ->> 'slackChannel', '/', 2) <> ''
    UNION ALL SELECT 2, n, json_build_object('name', 'Error alert to ' || address, 'channel', 'email', 'key', 'error-email:' || address || ':' || e.type, 'channelData', json_build_object('email', address)) FROM e, emails
    UNION ALL SELECT 3, n, json_build_object('name', 'Error alert to ' || COALESCE(substring(address FROM '^\w+://(?:[^/@]*@)?([^/:?#]+)'), address), 'channel', 'webhook', 'key', 'error-webhook:' || address || ':' || e.type,
      'channelData', json_build_object('url', address)) FROM e, hooks
  )
  SELECT e.project_id, COALESCE((SELECT 'Invalid email: ' || address FROM emails WHERE address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' LIMIT 1), (SELECT 'Invalid url: ' || address FROM hooks WHERE address !~* '^https?://[^/\s]+' LIMIT 1)),
    COALESCE((SELECT json_agg(CAST(CAST(c AS jsonb) || jsonb_build_object('environmentTypes', jsonb_build_array(e.type)) AS json) ORDER BY kind, n) FROM wanted), '[]')
  FROM e
$$;

-- Takes away the channels for errors that the form no longer names. One that tells of more than errors stays, and so do the ones to
-- Slack while no workspace is connected.
CREATE FUNCTION drop_error_alerts(environment text, said jsonb) RETURNS bigint LANGUAGE sql AS $$
  WITH gone AS (
    DELETE FROM alert_channels c USING environments e
    WHERE e.id = environment AND c.project_id = e.project_id AND c.alert_types = '{error_group}' AND e.type = ANY (c.environment_types)
      AND (c.kind <> 'slack' OR said ->> 'slackIntegrationId' <> '')
      AND NOT EXISTS (SELECT 1 FROM asked_error_alerts(environment, said) a CROSS JOIN LATERAL json_array_elements(a.channels) w WHERE w ->> 'key' = c.own_key) RETURNING 1
  )
  SELECT count(*) FROM gone
$$;

CREATE FUNCTION alert_type_name(type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE type WHEN 'run_failure' THEN 'TASK_RUN' ELSE upper(type) END $$;

-- The channels that tell of this kind of environment, newest first. `opened` are the secrets of the webhooks, by channel.
CREATE FUNCTION alert_channels_shown(environment text, opened jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('mode', 'legacy', 'canWrite', true, 'limits', json_build_object('used', (SELECT count(*) FROM alert_channels a WHERE a.project_id = (SELECT project_id FROM environments WHERE id = environment)), 'limit', 100000000),
    'alertChannels', COALESCE(json_agg(json_build_object('id', c.id, 'friendlyId', c.id, 'name', c.name, 'type', upper(c.kind), 'projectId', c.project_id, 'enabled', c.enabled, 'deduplicationKey', COALESCE(c.own_key, c.id),
      'userProvidedDeduplicationKey', c.own_key IS NOT NULL, 'integrationId', c.slack_integration_id, 'environmentTypes', c.environment_types, 'createdAt', iso(c.created_at), 'updatedAt', iso(c.created_at),
      'alertTypes', ARRAY(SELECT alert_type_name(t) FROM unnest(c.alert_types) t),
      'properties', CASE c.kind WHEN 'email' THEN json_build_object('type', 'EMAIL', 'email', c.address) WHEN 'slack' THEN json_build_object('type', 'SLACK', 'channelId', c.address, 'channelName', c.slack_channel_name)
        ELSE json_build_object('type', 'WEBHOOK', 'url', c.address, 'secret', opened ->> c.id) END) ORDER BY c.created_at DESC, c.id DESC), '[]'))
  FROM alert_channels c JOIN environments e ON e.id = environment AND c.project_id = e.project_id AND e.type = ANY (c.environment_types)
$$;

-- Turns a channel on or off, or takes it away, and says so. No row when the project has none like that.
CREATE FUNCTION change_alert_channel(environment text, channel text, action text) RETURNS TABLE (said text) LANGUAGE plpgsql AS $$
DECLARE
  c alert_channels;
BEGIN
  SELECT a.* INTO c FROM alert_channels a JOIN environments e ON e.project_id = a.project_id WHERE e.id = environment AND a.id = channel FOR UPDATE OF a;
  IF c.id IS NULL THEN RETURN; END IF;
  IF action = 'delete' THEN DELETE FROM alert_channels WHERE id = c.id;
  ELSE UPDATE alert_channels SET enabled = action = 'enable' WHERE id = c.id; END IF;
  IF action = 'enable' AND 'error_group' = ANY (c.alert_types) THEN INSERT INTO error_watches (project_id) VALUES (c.project_id) ON CONFLICT DO NOTHING; END IF;
  RETURN QUERY SELECT format('%s %s alert', CASE action WHEN 'delete' THEN 'Deleted' WHEN 'enable' THEN 'Enabled' ELSE 'Disabled' END, c.name);
END $$;

CREATE FUNCTION session_state(s sessions) RETURNS text LANGUAGE sql STABLE AS $$ SELECT upper(COALESCE(session_ended(s), 'active')) $$;
CREATE FUNCTION session_tags(s sessions) RETURNS text[] LANGUAGE sql STABLE AS $$ SELECT ARRAY(SELECT t FROM unnest(s.tags) t ORDER BY t) $$;

-- One page of the sessions of an environment.
CREATE FUNCTION sessions_page(environment text, person text, asked jsonb, size integer DEFAULT 25) RETURNS json LANGUAGE sql STABLE AS $$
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
    'sessions', COALESCE((SELECT json_agg(json_build_object('id', s.id, 'friendlyId', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'isTest', COALESCE(r.is_test, false), 'tags', session_tags(s),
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

-- A session in full, but for its messages. Null when the environment has none like that.
CREATE FUNCTION session_shown(environment text, named text, person text, origin text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', s.id, 'friendlyId', s.id, 'externalId', s.external_id, 'type', s.type, 'taskIdentifier', s.task, 'isTest', COALESCE(now_on.is_test, false), 'tags', session_tags(s), 'metadata', s.metadata,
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

-- The channels of a session besides its own two, by name.
CREATE FUNCTION session_channels(environment text, named text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(DISTINCT c.channel), '[]') FROM find_session(environment, named) s
  JOIN streams t ON t.environment_id = environment AND starts_with(t.id, 'session:' || environment || ':') CROSS JOIN LATERAL (SELECT split_part(t.id, ':', 4) AS channel, split_part(t.id, ':', 3) AS io) c
  WHERE s.id IS NOT NULL AND c.channel <> '' AND t.id = session_stream(environment, session_key(s), c.io, c.channel)
$$;

-- One page of the runs of a session, newest first and numbered from the oldest. `answer` is null when the session or the run asked for is not there.
CREATE FUNCTION session_runs_page(environment text, named text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT s, CASE WHEN asked ->> 'page[size]' ~ '^\d{1,3}$' THEN LEAST(GREATEST(CAST(asked ->> 'page[size]' AS integer), 1), 100) ELSE 20 END AS size, NULLIF(asked ->> 'page[after]', '') AS after, NULLIF(asked ->> 'run', '') AS run
    FROM find_session(environment, named) s WHERE s.id IS NOT NULL
  ), numbered AS (
    SELECT l.*, row_number() OVER (ORDER BY l.created_at, l.run_id) AS number, lag(l.run_id) OVER (ORDER BY l.created_at, l.run_id) AS before FROM q JOIN session_runs l ON l.session_id = (q.s).id
  ), edge AS (
    SELECT COALESCE((SELECT number - 1 FROM numbered, q WHERE run_id = q.after), (SELECT number FROM numbered, q WHERE run_id = q.run), CASE WHEN q.after IS NULL AND q.run IS NULL THEN (SELECT count(*) FROM numbered) END) AS top FROM q
  ), page AS (
    SELECT n.*, r, b.status AS status_before FROM q, edge, numbered n JOIN runs r ON r.id = n.run_id LEFT JOIN runs b ON b.id = n.before WHERE n.number <= edge.top AND n.number > edge.top - q.size
  )
  SELECT json_build_object(
    'data', COALESCE((SELECT json_agg(json_build_object('number', number, 'friendlyId', run_id, 'reason', reason, 'afterCrash', COALESCE(status_before IN ('CRASHED', 'SYSTEM_FAILURE'), false), 'triggeredAt', iso(created_at),
      'status', run_status(r), 'createdAt', iso((r).created_at), 'startedAt', iso((r).started_at), 'completedAt', iso((r).finished_at), 'finishedAt', iso((r).finished_at)) ORDER BY number DESC) FROM page), '[]'),
    'pagination', json_strip_nulls(json_build_object('next', (SELECT run_id FROM page WHERE number > 1 ORDER BY number LIMIT CASE WHEN edge.top > q.size THEN 1 ELSE 0 END))),
    'totalCount', (SELECT count(*) FROM numbered),
    'view', COALESCE((SELECT json_object_agg(run_id, json_build_object('spanId', (r).span_id)) FROM page), '{}'),
    'session', json_build_object('closedAt', iso((q.s).closed_at), 'closedReason', (q.s).closed_reason, 'expiresAt', iso((q.s).expires_at), 'updatedAt', iso((q.s).updated_at), 'currentRunFriendlyId', (q.s).current_run_id))
  FROM q CROSS JOIN edge WHERE edge.top IS NOT NULL
$$;

-- What a project may use and how much of it it does. Nothing here limits how often the API is called, so no rate is told.
CREATE FUNCTION limits_shown(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('isOnTopPlan', false, 'schedulePurchase', NULL, 'branchPurchase', NULL, 'rateLimits', NULL,
    'quotas', json_build_object(
      'projects', json_build_object('name', 'Projects', 'description', 'Maximum number of projects in this organization', 'limit', o.max_projects,
        'currentUsage', (SELECT count(*) FROM projects x WHERE x.organization_id = o.id AND x.deleted_at IS NULL), 'source', 'default', 'isUpgradable', true),
      'batchProcessingConcurrency', json_build_object('name', 'Batch trigger processing concurrency', 'description', 'When you send a batch trigger, we convert it into individual runs in parallel. This is the maximum number of batches being converted into runs at once. It does not limit how many batch runs can be executing.',
        'limit', NULL, 'currentUsage', (SELECT count(*) FROM batches b WHERE b.environment_id = e.id AND b.status = 'PROCESSING'), 'source', 'default', 'canExceed', true, 'isUpgradable', true),
      'queueSize', json_build_object('name', 'Max queued runs', 'description', 'Maximum pending runs per individual queue in this environment', 'limit', NULL, 'currentUsage', 0, 'source', 'default', 'isUpgradable', true)),
    'features', json_build_object(
      'hasStagingEnvironment', json_build_object('name', 'Staging/Preview environments', 'description', 'Access to staging/preview environments for testing before production', 'enabled', EXISTS (SELECT 1 FROM environments x WHERE x.project_id = p.id AND x.type IN ('STAGING', 'PREVIEW'))),
      'support', json_build_object('name', 'Support level', 'description', 'Type of support available for your plan', 'enabled', true, 'value', 'Community'),
      'includedUsage', json_build_object('name', 'Included usage credits', 'description', 'Usage credits included with your plan each month', 'enabled', false, 'value', 0)),
    'planName', NULL, 'organizationId', o.id, 'canManageBilling', false, 'autoReloadPollIntervalMs', 5000)
  FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = p.organization_id WHERE e.id = environment
$$;
