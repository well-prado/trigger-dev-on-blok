-- The screens of the actions over many runs: made from the filters of the runs page, into another environment or version when
-- asked, with an e-mail at the end.
ALTER TABLE bulk_actions
  -- The version runs started again are held to, 'original' for the one each had; null for the current one.
  ADD version text,
  -- Where runs started again go, when not to their own environment.
  ADD into_environment text,
  ADD notifies boolean NOT NULL DEFAULT false;

-- The filters of a runs page that say anything, by the names of its address.
CREATE FUNCTION runs_filters(asked jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('tasks', asked_list(asked, 'tasks'), 'versions', asked_list(asked, 'versions'), 'statuses', asked_list(asked, 'statuses'), 'tags', asked_list(asked, 'tags'),
    'queues', asked_list(asked, 'queues'), 'regions', asked_list(asked, 'regions'), 'machines', asked_list(asked, 'machines'), 'sources', asked_list(asked, 'sources'), 'runId', asked_list(asked, 'runId'),
    'bulkId', NULLIF(asked ->> 'bulkId', ''), 'batchId', NULLIF(asked ->> 'batchId', ''), 'scheduleId', NULLIF(asked ->> 'scheduleId', ''), 'errorId', NULLIF(asked ->> 'errorId', ''),
    'period', NULLIF(asked ->> 'period', ''), 'from', milliseconds(read_date(NULLIF(asked ->> 'from', ''))), 'to', milliseconds(read_date(NULLIF(asked ->> 'to', ''))),
    'rootOnly', COALESCE(asked ->> 'rootOnly' = 'true', false)))
$$;

-- The same with its period turned into dates that stay, so runs made later are not found.
CREATE FUNCTION frozen_filters(asked jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN f ? 'runId' AND NOT f ?| '{period,from,to}' THEN f
    ELSE f - 'period' || jsonb_strip_nulls(jsonb_build_object('from', COALESCE(milliseconds(now() - read_period(f ->> 'period')), CAST(f ->> 'from' AS bigint), CASE WHEN NOT f ?| '{period,to}' THEN milliseconds(now() - interval '7 days') END),
      'to', CASE WHEN read_period(f ->> 'period') IS NOT NULL OR NOT f ? 'to' THEN milliseconds(now()) + 1 ELSE CAST(f ->> 'to' AS bigint) END)) END
  FROM runs_filters(asked) f
$$;

-- The first filter that cannot be read, which would make an action cover other runs than the page shows; null when all can.
CREATE FUNCTION unread_filter(asked jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'Fix or remove the ignored filter first: ' || string_agg(format('%s "%s" %s', title, value, reason), '; ') FROM (
    SELECT 'Status' AS title, s AS value, 'isn''t a run status' AS reason FROM unnest(asked_list(asked, 'statuses')) s
    WHERE upper(s) <> ALL ('{PENDING,CANCELED,TIMED_OUT,DELAYED,PENDING_VERSION,WAITING_FOR_DEPLOY,DEQUEUED,EXECUTING,WAITING_TO_RESUME,RETRYING_AFTER_FAILURE,PAUSED,INTERRUPTED,COMPLETED_SUCCESSFULLY,COMPLETED_WITH_ERRORS,SYSTEM_FAILURE,CRASHED,EXPIRED,QUEUED,REATTEMPTING,FROZEN,WAITING,COMPLETED,FAILED}')
    UNION ALL SELECT 'Machine', m, 'isn''t a machine preset' FROM unnest(asked_list(asked, 'machines')) m WHERE m <> ALL ('{micro,small-1x,small-2x,medium-1x,medium-2x,large-1x,large-2x}')
    UNION ALL SELECT 'Period', p, 'isn''t a time period' FROM (VALUES (NULLIF(asked ->> 'period', ''))) t (p) WHERE p <> 'all' AND read_period(p) IS NULL
    UNION ALL SELECT initcap(d.key), d.value, 'isn''t a date' FROM jsonb_each_text(asked) d WHERE d.key IN ('from', 'to') AND d.value !~ '^(\d{1,15}|\d{4}-\d\d-\d\d.*)?$'
  ) wrong
$$;

-- What kind of task a run is of, as its version says it, or else by what started it.
CREATE FUNCTION run_kind(r runs) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT trigger_source(t.trigger_source) FROM worker_tasks t WHERE t.worker_id = COALESCE(r.worker_id, current_worker(r.environment_id)) AND t.task = r.task),
    CASE WHEN r.schedule_id IS NOT NULL THEN 'SCHEDULED' WHEN EXISTS (SELECT 1 FROM session_runs s WHERE s.run_id = r.id) THEN 'AGENT' ELSE 'STANDARD' END)
$$;

-- The runs the filters of a runs page mean. Asked for by id, runs of any time.
CREATE OR REPLACE FUNCTION runs_asked(environment text, asked jsonb) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM (
    SELECT asked_list(asked, 'runId') AS ids, asked_list(asked, 'tasks') AS tasks, statuses_meant(asked_list(asked, 'statuses')) AS statuses, asked_list(asked, 'tags') AS tags,
      asked_list(asked, 'queues') AS queues, asked_list(asked, 'versions') AS versions, asked_list(asked, 'regions') AS regions, asked_list(asked, 'machines') AS machines,
      asked_list(asked, 'sources') AS sources, NULLIF(asked ->> 'batchId', '') AS batch, NULLIF(asked ->> 'scheduleId', '') AS schedule, NULLIF(asked ->> 'bulkId', '') AS bulk,
      regexp_replace(NULLIF(asked ->> 'errorId', ''), '^error_', '') AS error, asked ->> 'rootOnly' = 'true' AS root_only,
      COALESCE(CASE WHEN asked ->> 'period' = 'all' THEN '-infinity' ELSE now() - read_period(asked ->> 'period') END, read_date(NULLIF(asked ->> 'from', '')),
        CASE WHEN asked_list(asked, 'runId') IS NULL AND NULLIF(asked ->> 'to', '') IS NULL THEN now() - interval '7 days' ELSE '-infinity' END) AS since,
      COALESCE(read_date(NULLIF(asked ->> 'to', '')), 'infinity') AS until
  ) f JOIN runs r ON r.environment_id = environment AND r.created_at BETWEEN f.since AND f.until
  WHERE (f.ids IS NULL OR r.id = ANY (f.ids)) AND (f.tasks IS NULL OR r.task = ANY (f.tasks)) AND (f.statuses IS NULL OR r.status = ANY (f.statuses))
    AND (f.tags IS NULL OR r.tags && f.tags) AND (f.queues IS NULL OR r.queue = ANY (f.queues)) AND (f.versions IS NULL OR r.locked_version = ANY (f.versions))
    AND (f.regions IS NULL OR COALESCE(r.region, r.environment_id) = ANY (f.regions)) AND (f.machines IS NULL OR r.machine = ANY (f.machines))
    AND (f.batch IS NULL OR r.batch_id = f.batch) AND (f.schedule IS NULL OR r.schedule_id = f.schedule) AND (f.error IS NULL OR r.error_fingerprint = f.error)
    AND (f.bulk IS NULL OR r.bulk_actions @> ARRAY[f.bulk])
    AND (NOT COALESCE(f.root_only, false) OR r.root_id IS NULL)
    AND (f.sources IS NULL OR run_kind(r) = ANY (f.sources))
$$;

-- The newest actions of an environment, to choose from in a filter, with the chosen one wherever it is.
CREATE FUNCTION recent_bulk_actions(environment text, chosen text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(json_build_object('id', id, 'type', type, 'createdAt', iso(created_at), 'name', COALESCE(NULLIF(name, ''), id)) ORDER BY place), '[]')
  FROM (SELECT b.*, row_number() OVER (ORDER BY created_at DESC, id DESC) AS place FROM bulk_actions b WHERE environment_id = environment) b WHERE place <= 20 OR id = chosen
$$;

-- One page of those runs, as the original's run lists read it.
CREATE OR REPLACE FUNCTION runs_page(environment text, asked jsonb, size integer) RETURNS json LANGUAGE sql STABLE AS $$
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
    'possibleTasks', possible_tasks(environment), 'bulkActions', recent_bulk_actions(environment, NULLIF(asked ->> 'bulkId', '')),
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

-- The runs of an environment that a filter finds: named ones, those that match all it says, or those of a runs page (`asked`).
CREATE OR REPLACE FUNCTION runs_of(environment text, f jsonb) RETURNS SETOF runs LANGUAGE sql STABLE AS $$
  SELECT r.* FROM runs_asked(environment, f -> 'asked') r WHERE f ? 'asked'
  UNION ALL
  SELECT r.* FROM runs r WHERE r.environment_id = environment AND NOT f ? 'asked'
    AND (NOT f ? 'runIds' OR r.id IN (SELECT jsonb_array_elements_text(f -> 'runIds')))
    AND (NOT f ? 'from' OR r.created_at >= CAST(f ->> 'from' AS timestamptz))
    AND (NOT f ? 'to' OR r.created_at <= CAST(f ->> 'to' AS timestamptz))
    AND (NOT f ? 'statuses' OR f -> 'statuses' ? r.status)
    AND (NOT f ? 'tasks' OR f -> 'tasks' ? r.task)
    AND (NOT f ? 'tags' OR r.tags && ARRAY(SELECT jsonb_array_elements_text(f -> 'tags')))
    AND (NOT f ? 'queues' OR f -> 'queues' ? r.queue)
    AND (NOT f ? 'machines' OR f -> 'machines' ? r.machine)
    AND (NOT f ? 'regions' OR f -> 'regions' ? COALESCE(r.region, r.environment_id))
    AND (NOT f ? 'versions' OR f -> 'versions' ? r.locked_version)
    AND (NOT f ? 'bulkAction' OR r.bulk_actions @> ARRAY[f ->> 'bulkAction'])
    AND (NOT f ? 'batch' OR r.batch_id = f ->> 'batch')
    AND (NOT f ? 'schedule' OR r.schedule_id = f ->> 'schedule')
    AND (NOT f ? 'isTest' OR r.is_test = CAST(f ->> 'isTest' AS boolean))
$$;

DROP FUNCTION replay_runs(text, text[], text, text);
-- New runs with the task, payload, tags and settings of old ones, for an action over many when there is one. They go to `into`
-- when it is said, but for those whose payload is a file, which is only of its own environment; and to `wanted_version`.
CREATE FUNCTION replay_runs(environment text, ids text[], wanted_region text, bulk text, into_environment text DEFAULT NULL, wanted_version text DEFAULT NULL) RETURNS SETOF text LANGUAGE sql AS $$
  INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload, payload_type, metadata, metadata_type, tags, queue,
    concurrency_key, limits, priority_ms, ready_at, ttl, ttl_seconds, expires_at, locked_version, max_attempts, max_duration_seconds, machine, is_test,
    trigger_function, replayed_from, parent_span_id, region, bulk_actions)
  SELECT new_id('run_'), e.id, r.task, 'QUEUED', 'QUEUED', 'Run was replayed', r.payload, r.payload_type, r.metadata, r.metadata_type, r.tags,
    -- Its queue, or where there is none of that name, the one of the task.
    CASE WHEN r.environment_id = e.id OR EXISTS (SELECT 1 FROM queues q WHERE q.environment_id = e.id AND q.name = r.queue) THEN r.queue ELSE COALESCE(w.queue, 'task/' || r.task) END, r.concurrency_key,
    -- With the limits it held, or when it held none, those of its task now.
    choose_limits(COALESCE(w.limits, '[]'), CASE WHEN r.limits <> '[]' THEN jsonb_build_object('gates', r.limits) END), r.priority_ms, now() - make_interval(secs => r.priority_ms / 1000.0), t.ttl, t.seconds, now() + make_interval(secs => t.seconds), held.version, r.max_attempts,
    r.max_duration_seconds, r.machine, r.is_test, 'trigger', r.id, r.span_id,
    -- Where the old one went, unless that region is gone.
    CASE WHEN e.type <> 'DEVELOPMENT' THEN CASE WHEN o.region IS NOT NULL AND region_problem(e.id, o.region) IS NULL THEN o.region ELSE default_region(e.id) END END,
    array_remove(ARRAY[bulk], NULL)
  FROM runs r
  JOIN environments e ON e.id = COALESCE(into_environment, r.environment_id) AND (into_environment IS NULL OR e.archived_at IS NULL AND r.payload_type IS DISTINCT FROM 'application/store')
  CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(wanted_region, ''), r.region) AS region) o
  CROSS JOIN LATERAL (SELECT CASE wanted_version WHEN 'original' THEN r.locked_version ELSE wanted_version END AS version) held
  LEFT JOIN worker_tasks w ON w.worker_id = worker_for(e.id, held.version) AND w.task = r.task
  LEFT JOIN (VALUES ('DEVELOPMENT', '10m', 600)) t (type, ttl, seconds) ON t.type = e.type
  WHERE r.id = ANY (ids) AND r.environment_id = environment
  RETURNING id
$$;

DROP FUNCTION start_bulk_action(text, text, text, text, jsonb, text);
-- Makes one, whose first step the caller queues. `problem` is set and nothing is made when it may not begin. `settings` are
-- those of the panel: {"version"?, "into"?: another environment, "notifies"?}.
CREATE FUNCTION start_bulk_action(environment text, wanted text, title text, wanted_region text, wanted_filter jsonb, person text, settings jsonb DEFAULT '{}') RETURNS TABLE (id text, problem text, message text) LANGUAGE plpgsql AS $$
DECLARE
  replays boolean := wanted = 'replay';
  goes_to text := CASE WHEN replays THEN NULLIF(NULLIF(settings ->> 'into', ''), environment) END;
  held_to text := CASE WHEN replays THEN NULLIF(NULLIF(settings ->> 'version', ''), 'latest') END;
BEGIN
  -- One at a time, or two callers would both find room.
  IF replays THEN PERFORM 1 FROM environments e WHERE e.id = environment FOR NO KEY UPDATE; END IF;
  SELECT p.problem, p.message INTO problem, message FROM (VALUES
    -- One that has not moved for half an hour is not going any more.
    ('too_many', CASE WHEN (SELECT count(*) FROM bulk_actions b WHERE b.environment_id = environment AND b.type = 'REPLAY' AND b.status = 'PENDING' AND b.moved_at > now() - interval '30 minutes') >= 3
      THEN 'You can only run 3 bulk replays at a time in this environment. Wait for an in-progress replay to finish before starting another.' END),
    ('region', region_unknown(wanted_region)),
    ('environment', CASE WHEN goes_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM environments e, json_array_elements(environment_choices(e.project_id, person)) c WHERE e.id = environment AND c ->> 'id' = goes_to)
      THEN 'Environment not found' END),
    ('version', CASE WHEN goes_to IS NOT NULL AND held_to = 'original'
      THEN '"Same as original run" only works when replaying into the same environment. Pick Current version or one of that environment''s versions.'
      WHEN held_to <> 'original' AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.environment_id = COALESCE(goes_to, environment) AND w.version = held_to) THEN format('Version %s was not found in that environment', held_to) END)
  ) p (problem, message) WHERE replays AND p.message IS NOT NULL LIMIT 1;
  IF problem IS NULL THEN
    INSERT INTO bulk_actions AS b (environment_id, person_id, name, type, filter, region, version, into_environment, notifies, total)
    VALUES (environment, person, NULLIF(title, ''), upper(wanted), wanted_filter, CASE WHEN replays THEN NULLIF(wanted_region, '') END, held_to, goes_to, COALESCE(CAST(settings ->> 'notifies' AS boolean), false),
      (SELECT count(*) FROM runs_of(environment, wanted_filter))) RETURNING b.id INTO id;
  END IF;
  RETURN NEXT;
END
$$;

-- Does one step, and says if there is another.
CREATE OR REPLACE FUNCTION move_bulk_action(moving text, most integer) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  b bulk_actions;
  found runs[];
  ids text[];
  over text[];
  done integer;
  started text[];
  refused text;
  more boolean;
BEGIN
  SELECT * INTO b FROM bulk_actions WHERE id = moving FOR UPDATE;
  IF b.status IS DISTINCT FROM 'PENDING' THEN RETURN false; END IF;
  found := ARRAY(SELECT r FROM runs_of(b.environment_id, b.filter) r WHERE b.seen_id IS NULL OR (r.created_at, r.id) < (b.seen_at, b.seen_id) ORDER BY r.created_at DESC, r.id DESC LIMIT most + 1);
  more := cardinality(found) > most;
  found := found[1:most];
  ids := ARRAY(SELECT r.id FROM unnest(found) r);
  IF b.type = 'CANCEL' THEN
    over := ARRAY(SELECT r.id FROM runs r WHERE r.id = ANY (ids) AND r.execution_status IN ('FINISHED', 'PENDING_CANCEL') ORDER BY r.id FOR NO KEY UPDATE);
    done := cancel_runs(ids, 'Bulk action ' || b.id || ' cancelled run', false);
    UPDATE runs SET bulk_actions = bulk_actions || b.id WHERE id = ANY (ids);
    refused := 'Already finished';
  ELSE
    started := ARRAY(SELECT replay_runs(b.environment_id, ids, b.region, b.id, b.into_environment, b.version));
    done := cardinality(started);
    over := ARRAY(SELECT unnest(ids) EXCEPT SELECT replayed_from FROM runs WHERE id = ANY (started));
    refused := CASE WHEN EXISTS (SELECT 1 FROM environments e WHERE e.id = COALESCE(b.into_environment, b.environment_id) AND e.archived_at IS NULL)
      THEN 'The run''s payload couldn''t be copied to that environment' ELSE 'Can''t replay a run on an archived environment' END;
  END IF;
  INSERT INTO bulk_action_failures (bulk_action_id, run_id, reason) SELECT b.id, id, refused FROM unnest(over) id LIMIT GREATEST(0, 1000 - b.failed);
  UPDATE bulk_actions SET succeeded = succeeded + done, failed = failed + cardinality(ids) - done, moved_at = now(),
    seen_at = COALESCE((found[cardinality(found)]).created_at, seen_at), seen_id = COALESCE((found[cardinality(found)]).id, seen_id),
    status = CASE WHEN more THEN 'PENDING' ELSE 'COMPLETED' END, completed_at = CASE WHEN NOT more THEN now() END
  WHERE id = b.id;
  RETURN more;
END
$$;

-- How the runs it did nothing with split: those over already and those that failed, of which it keeps 1,000 each.
CREATE FUNCTION bulk_action_failures_split(b bulk_actions) RETURNS TABLE (recorded bigint, "alreadyFinished" bigint, unclassified bigint, capped boolean) LANGUAGE sql STABLE AS $$
  SELECT rows_kept, over + CASE WHEN over >= 1000 AND rows_kept - over < 1000 THEN missing ELSE 0 END, CASE WHEN over >= 1000 AND rows_kept - over < 1000 OR over < 1000 AND rows_kept - over >= 1000 THEN 0 ELSE missing END,
    missing > 0 AND (over >= 1000 OR rows_kept - over >= 1000)
  FROM (SELECT count(*) AS rows_kept, count(*) FILTER (WHERE reason = 'Already finished') AS over, GREATEST(0, b.failed - count(*)) AS missing FROM bulk_action_failures WHERE bulk_action_id = b.id) c
$$;

-- Who asked for one, as its pages name them.
CREATE FUNCTION bulk_action_person(person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('name', person_name(u.id), 'avatarUrl', d.avatar_url) FROM blok_auth_users u LEFT JOIN dashboard_people d ON d.user_id = u.id WHERE u.id = person
$$;

-- Its filter by the names of the runs page: as it was asked for there, or as the API reads it.
CREATE FUNCTION bulk_action_filters(f jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN f ? 'asked' THEN f -> 'asked' ELSE jsonb_strip_nulls(jsonb_build_object('runId', f -> 'runIds', 'tasks', f -> 'tasks', 'versions', f -> 'versions', 'tags', f -> 'tags', 'queues', f -> 'queues', 'regions', f -> 'regions',
    'machines', f -> 'machines', 'bulkId', f -> 'bulkAction', 'batchId', f -> 'batch', 'scheduleId', f -> 'schedule', 'from', milliseconds(read_date(f ->> 'from')), 'to', milliseconds(read_date(f ->> 'to')),
    'statuses', (SELECT jsonb_agg(CASE s WHEN 'COMPLETED' THEN 'COMPLETED_SUCCESSFULLY' WHEN 'FAILED' THEN 'COMPLETED_WITH_ERRORS' WHEN 'QUEUED' THEN 'PENDING' WHEN 'WAITING' THEN 'WAITING_TO_RESUME'
      WHEN 'REATTEMPTING' THEN 'RETRYING_AFTER_FAILURE' WHEN 'FROZEN' THEN 'PAUSED' ELSE s END) FROM jsonb_array_elements_text(f -> 'statuses') s))) END
$$;
