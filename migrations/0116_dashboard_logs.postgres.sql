-- The page of logs: every span, line and exception of an environment, by when it ended, newest first. They are read from the
-- tables of the traces and of the runs, kept 7 days as those are.
CREATE INDEX run_events_ended ON run_events (environment_id, (started_ns + duration_ns)) WHERE NOT is_partial;
CREATE INDEX runs_ended ON runs (environment_id, (nanoseconds(finished_at))) WHERE finished_at IS NOT NULL;

CREATE OR REPLACE FUNCTION dashboard_root(person text, origin text, timezone text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object(
    'user', dashboard_user(person), 'isViewingAsUser', false, 'adminDashboardEnabled', false,
    'features', '{"isManagedCloud":false,"hasPrivateConnections":false,"webhooksEnabled":true,"logsAvailable":true,"isMcpServerEnabled":false,"queueMetricsQueryTables":false,"queueMetricsEnabled":false,"alertsConfigured":false}'::json,
    'appEnv', 'production', 'appOrigin', origin, 'apiOrigin', origin, 'dashboardAgentBaseUrl', origin, 'triggerCliTag', '4.9.10', 'timezone', COALESCE(timezone, 'UTC'),
    'showThemeSwitcher', person IS NOT NULL,
    'iconContrast', COALESCE(p.said -> 'iconContrast', 'false'), 'underlineLinks', COALESCE(p.said -> 'underlineLinks', 'false'),
    'themePreference', COALESCE(p.said ->> 'theme', 'dark'),
    'systemThemes', json_build_object('light', COALESCE(p.said ->> 'systemLightTheme', 'light'), 'dark', COALESCE(p.said ->> 'systemDarkTheme', 'dark')),
    'themeContrast', COALESCE(p.said -> 'contrast', '0'))
  FROM (SELECT (SELECT preferences FROM dashboard_people WHERE user_id = person) AS said) p
$$;

-- A text as it is searched: in small letters, with one space for all that is neither a letter, a digit nor one of _./:@+- and none
-- around a colon, so `"id": 7` is found as id:7.
CREATE FUNCTION searchable(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT replace(replace(regexp_replace(lower(value), '[^a-z0-9_./:@+\u0080-\U0010ffff-]+', ' ', 'g'), ' :', ':'), ': ', ':')
$$;

-- The spans and lines of an environment that ended from `low` to `high`, and the runs that did, newest first and no more than
-- `most`. `cursor_*` is the last one read before. A span still open is not one yet, nor is what its run says of it when it ends.
CREATE FUNCTION log_rows(environment text, low bigint, high bigint, run text, span text, cursor_trace text, cursor_span text, most integer)
RETURNS TABLE (ended_ns bigint, trace_id text, span_id text, parent_id text, run_id text, level text, status text, message text, started_ns bigint, attributes json, error json, events json) LANGUAGE sql STABLE AS $$
  SELECT * FROM (
    (SELECT e.started_ns + e.duration_ns AS ended_ns, e.trace_id, e.span_id, e.parent_id, e.run_id, e.level, CASE WHEN e.is_error THEN 'ERROR' ELSE 'OK' END AS status, e.message, e.started_ns, e.properties, CAST(NULL AS json), e.events
    FROM run_events e WHERE e.environment_id = environment AND NOT e.is_partial AND e.started_ns + e.duration_ns BETWEEN low AND high AND (run IS NULL OR e.run_id = run) AND (span IS NULL OR e.span_id = span)
      AND (cursor_trace IS NULL OR (e.started_ns + e.duration_ns, e.trace_id, e.span_id) < (high, cursor_trace, cursor_span))
    ORDER BY e.started_ns + e.duration_ns DESC, e.trace_id DESC, e.span_id DESC LIMIT most)
    UNION ALL
    (SELECT nanoseconds(r.finished_at), r.trace_id, r.span_id, r.parent_span_id, r.id, 'TRACE', CASE r.status WHEN 'COMPLETED' THEN 'OK' WHEN 'CANCELED' THEN 'CANCELLED' ELSE 'ERROR' END, r.task, nanoseconds(r.created_at), NULL, r.error, NULL
    FROM runs r WHERE r.environment_id = environment AND r.finished_at IS NOT NULL AND nanoseconds(r.finished_at) BETWEEN low AND high AND (run IS NULL OR r.id = run) AND (span IS NULL OR r.span_id = span)
      AND (cursor_trace IS NULL OR (nanoseconds(r.finished_at), r.trace_id, r.span_id) < (high, cursor_trace, cursor_span))
    ORDER BY nanoseconds(r.finished_at) DESC, r.trace_id DESC, r.span_id DESC LIMIT most)
  ) s ORDER BY s.ended_ns DESC, s.trace_id DESC, s.span_id DESC LIMIT most
$$;

-- What the page tells of one of those rows: itself, and each exception it recorded after it began.
CREATE FUNCTION log_entries(level text, status text, message text, started_ns bigint, ended_ns bigint, attributes json, error json, events json)
RETURNS TABLE (kind text, state text, name text, text text, started bigint, about json) LANGUAGE sql STABLE AS $$
  SELECT CASE level WHEN 'TRACE' THEN 'SPAN' ELSE 'LOG_' || level END, status, message, CASE WHEN status = 'ERROR' THEN COALESCE(NULLIF(shown_error(error) ->> 'message', ''), NULLIF(attributes ->> 'error.message', ''), message) ELSE message END,
    started_ns, CASE WHEN status = 'ERROR' AND error IS NOT NULL THEN json_build_object('error', shown_error(error)) ELSE attributes END
  UNION ALL
  SELECT 'SPAN_EVENT', 'ERROR', v ->> 'name', COALESCE(NULLIF(v #>> '{properties,exception.message}', ''), v ->> 'name'), nanoseconds(CAST(v ->> 'time' AS timestamptz)),
    json_build_object('error', present_members(json_build_object('name', v #> '{properties,exception.type}', 'message', v #> '{properties,exception.message}', 'stackTrace', v #> '{properties,exception.stacktrace}')))
  FROM json_array_elements(events) AS v WHERE v ->> 'name' = 'exception' AND nanoseconds(CAST(v ->> 'time' AS timestamptz)) > started_ns
$$;

CREATE FUNCTION log_time(ns bigint) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(to_timestamp(ns / 1000000000) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '.' || lpad(CAST(ns % 1000000000 AS text), 9, '0')
$$;

CREATE FUNCTION log_level(kind text, state text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN state = 'ERROR' THEN 'ERROR' WHEN kind = 'SPAN' THEN 'TRACE' WHEN kind = 'LOG_LOG' THEN 'INFO' ELSE substr(kind, 5) END
$$;

-- One page of logs with the filters of the address. A page reads no more than `most` rows, however few match, and then tells
-- how far it came: the page asks for the next ones by itself. `error` says what is wrong with the search.
CREATE FUNCTION logs_page(environment text, asked jsonb, most integer DEFAULT 20000) RETURNS json LANGUAGE plpgsql STABLE SET plan_cache_mode = force_custom_plan SET jit = off AS $$
DECLARE
  begun timestamptz := clock_timestamp();
  size integer := LEAST(CASE WHEN asked ->> 'pageSize' ~ '^[1-9]\d{0,3}$' THEN CAST(asked ->> 'pageSize' AS integer) ELSE 50 END, 100);
  term text := trim(searchable(left(COALESCE(asked ->> 'search', ''), 1000)));
  part text := (SELECT p FROM regexp_split_to_table(term, '[ :]+') p ORDER BY length(p) DESC LIMIT 1);
  word text := CASE WHEN term ~ '^[a-z]+$' THEN '(^|[^a-z0-9\u0080-\U0010ffff])' || term || '($|[^a-z0-9\u0080-\U0010ffff])' END;
  levels text[] := (SELECT array_agg(l) FROM unnest(asked_list(asked, 'levels')) l WHERE l IN ('TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR'));
  tasks text[] := asked_list(asked, 'tasks');
  run text := NULLIF(asked ->> 'runId', '');
  period interval := read_period(NULLIF(asked ->> 'period', ''));
  since timestamptz := CASE WHEN period IS NULL THEN read_date(substring(asked ->> 'from' FROM '^\d{1,15}$')) END;
  until timestamptz := CASE WHEN period IS NULL THEN read_date(substring(asked ->> 'to' FROM '^\d{1,15}$')) END;
  is_default boolean := since IS NULL AND until IS NULL AND COALESCE(period = interval '1 day', true);
  edge text[] := regexp_match(asked ->> 'cursor', '^(\d{1,18}|[1-8]\d{18})_([^_]*)_([^_]*)$');
  low bigint; high bigint; found json; amount integer; last text; ended bigint;
BEGIN
  IF COALESCE(trim(asked ->> 'search'), '') <> '' AND length(term) < 3 THEN
    RETURN json_build_object('error', 'Log searches must be at least 3 characters.');
  END IF;
  until := LEAST(until, now());
  since := GREATEST(COALESCE(since, until - COALESCE(period, interval '1 day')), now() - interval '7 days');
  low := nanoseconds(since);
  high := LEAST(COALESCE(CAST(edge[1] AS bigint), 9223372036854775807), nanoseconds(until) + 999999);

  SELECT count(*), json_agg(one ORDER BY place) FILTER (WHERE place <= size), max(at) FILTER (WHERE place = size), max(moment) FILTER (WHERE place = size) INTO amount, found, last, ended FROM (
    SELECT row_number() OVER (ORDER BY s.ended_ns DESC, s.trace_id DESC, s.span_id DESC) AS place, m.one, s.ended_ns AS moment, s.ended_ns || '_' || s.trace_id || '_' || s.span_id AS at
    FROM (SELECT * FROM log_rows(environment, low, high, run, NULL, edge[2], edge[3], most) o ORDER BY o.ended_ns DESC, o.trace_id DESC, o.span_id DESC OFFSET 0) s
    -- One by one, so the rows stay in order and the reading ends with the page.
    CROSS JOIN LATERAL (SELECT o.id, o.task FROM runs o WHERE o.id = s.run_id LIMIT 1) r CROSS JOIN LATERAL (
      SELECT json_agg(json_build_object('id', s.trace_id || '::' || s.span_id || '::' || s.run_id || '::' || log_time(l.started), 'runId', s.run_id, 'taskIdentifier', r.task, 'startTime', iso(to_timestamp(l.started / 1000000 / 1000.0)),
        'triggeredTimestamp', iso(to_timestamp(s.ended_ns / 1000000 / 1000.0)), 'traceId', s.trace_id, 'spanId', s.span_id, 'parentSpanId', s.parent_id, 'message', l.text, 'kind', l.kind, 'status', l.state,
        'duration', CASE l.kind WHEN 'SPAN_EVENT' THEN 0 ELSE s.ended_ns - s.started_ns END, 'level', log_level(l.kind, l.state)) ORDER BY l.kind DESC, l.started DESC) AS one
      FROM log_entries(s.level, s.status, s.message, s.started_ns, s.ended_ns, s.attributes, s.error, s.events) l
      CROSS JOIN LATERAL (SELECT CASE WHEN term <> '' THEN left(l.name, 2045) || ' ' || left(CAST(l.about AS text), 6140) END AS text) raw
      WHERE (levels IS NULL OR (log_level(l.kind, l.state) = ANY (levels) AND l.state <> 'CANCELLED'))
        AND (term = '' OR (strpos(lower(concat(raw.text, '')), part) > 0 AND CASE WHEN word IS NULL THEN strpos(searchable(raw.text), term) > 0 ELSE searchable(raw.text) ~ word END
          AND searchable(raw.text) !~ '/api/v1/waitpoints/tokens/[^/ ]+/callback/[^/ ]'))
    ) m WHERE m.one IS NOT NULL AND (tasks IS NULL OR r.task = ANY (tasks)) ORDER BY s.ended_ns DESC, s.trace_id DESC, s.span_id DESC LIMIT size + 1
  ) f;
  -- Fewer than a page: the next one goes on after the last row read, if there may be more.
  IF amount <= size THEN
    last := NULL;
    SELECT s.ended_ns || '_' || s.trace_id || '_' || s.span_id, s.ended_ns INTO last, ended FROM log_rows(environment, low, high, run, NULL, edge[2], edge[3], most) s OFFSET most - 1 LIMIT 1;
  END IF;

  RETURN json_build_object('logs', COALESCE((SELECT json_agg(l) FROM json_array_elements(found) p CROSS JOIN json_array_elements(p) l), '[]'),
    'pagination', present_members(json_build_object('next', last, 'cursorApplied', CASE WHEN asked ->> 'cursor' <> '' THEN edge IS NOT NULL END)), 'pageSize', size,
    'searchProgress', json_build_object('searchedTo', iso(CASE WHEN last IS NULL THEN since ELSE to_timestamp(ended / 1000000 / 1000.0) END), 'complete', last IS NULL, 'timedOut', false, 'stopped', false, 'expired', false,
      'queryElapsedMs', extract(epoch FROM clock_timestamp() - begun) * 1000),
    'possibleTasks', possible_tasks(environment), 'bulkActions', '[]'::json,
    'filters', json_build_object('tasks', COALESCE(tasks, '{}'), 'levels', COALESCE(levels, '{}'), 'from', iso(since), 'to', iso(until)),
    'hasFilters', tasks IS NOT NULL OR run IS NOT NULL OR levels IS NOT NULL OR term <> '' OR NOT is_default, 'hasAnyLogs', amount > 0, 'searchTerm', NULLIF(asked ->> 'search', ''),
    'searchExpansion', CASE WHEN last IS NULL AND term <> '' AND is_default AND amount = 0 THEN '{"nextPeriod":"7d"}'::json END,
    'retention', json_build_object('limitDays', 7, 'wasClamped', since > until - COALESCE(period, interval '1 day')));
END
$$;

-- One log by its id, with all it says; `about` as JSON text.
CREATE FUNCTION log_shown(environment text, id text) RETURNS TABLE (log json, about text) LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', $2, 'runId', r.id, 'taskIdentifier', r.task, 'startTime', iso(to_timestamp(l.started / 1000000 / 1000.0)), 'triggeredTimestamp', iso(to_timestamp(s.ended_ns / 1000000 / 1000.0)),
    'traceId', s.trace_id, 'spanId', s.span_id, 'parentSpanId', s.parent_id, 'message', l.name, 'kind', l.kind, 'status', l.state, 'duration', CASE l.kind WHEN 'SPAN_EVENT' THEN 0 ELSE s.ended_ns - s.started_ns END,
    'level', log_level(l.kind, l.state), 'runStatus', run_status(r)), CAST(l.about AS text)
  FROM regexp_match(id, '^(.*)::(.*)::(.*)::(.*)$') k JOIN runs r ON r.id = k[3] AND r.environment_id = environment
  CROSS JOIN LATERAL log_rows(environment, 0, 9223372036854775807, k[3], k[2], NULL, NULL, 1000) s
  CROSS JOIN LATERAL log_entries(s.level, s.status, s.message, s.started_ns, s.ended_ns, s.attributes, s.error, s.events) l
  WHERE s.trace_id = k[1] AND log_time(l.started) = k[4] LIMIT 1
$$;
