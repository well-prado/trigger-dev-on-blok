-- What the pages of tasks and schedules read.

-- Text as one part of an address.
CREATE FUNCTION url_encoded(said text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT string_agg(CASE WHEN c ~ '^[A-Za-z0-9_.!~*''()-]$' THEN c ELSE regexp_replace(upper(encode(convert_to(c, 'UTF8'), 'hex')), '(..)', '%\1', 'g') END, '' ORDER BY i) FROM regexp_split_to_table(said, '') WITH ORDINALITY t (c, i)
$$;

-- The four colours of the charts of runs.
CREATE FUNCTION run_status_group(r runs) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r.status = 'COMPLETED' THEN 'COMPLETED' WHEN r.status IN ('CANCELED', 'EXPIRED') THEN 'CANCELED' WHEN r.finished_at IS NOT NULL THEN 'FAILED' ELSE 'RUNNING' END
$$;

-- The width of a chart's bars, in seconds: the round one that gives about as many as wanted, and never over the most.
CREATE FUNCTION chart_step(since timestamptz, until timestamptz, wanted integer DEFAULT 72, most integer DEFAULT 120) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE((SELECT s FROM unnest('{1,5,10,15,30,60,120,300,600,900,1800,3600,7200,10800,21600,43200,86400,172800,604800}'::integer[]) s WHERE d.seconds / s <= most ORDER BY abs(d.seconds / s - wanted), s LIMIT 1), CAST(ceil(d.seconds / most) AS integer))
  FROM (SELECT GREATEST(ceil(extract(epoch FROM until - since)), 1) AS seconds) d
$$;

CREATE FUNCTION chart_bar(at timestamptz, step integer) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$ SELECT date_bin(step * interval '1 second', at, 'epoch') $$;

-- Runs already counted by bar and status, with the empty bars too.
CREATE TYPE charted_runs AS (bar timestamptz, status text, runs bigint);
CREATE FUNCTION zero_filled_chart(since timestamptz, until timestamptz, step integer, counts charted_runs[]) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  WITH counted AS (
    SELECT extract(epoch FROM c.bar) AS b, sum(c.runs) FILTER (WHERE c.status = 'COMPLETED') AS completed, sum(c.runs) FILTER (WHERE c.status = 'FAILED') AS failed,
      sum(c.runs) FILTER (WHERE c.status = 'CANCELED') AS canceled, sum(c.runs) FILTER (WHERE c.status = 'RUNNING') AS running FROM unnest(counts) c GROUP BY 1
  )
  SELECT json_build_object('data', COALESCE(json_agg(json_build_object('bucket', bars.b * 1000, 'COMPLETED', COALESCE(c.completed, 0), 'FAILED', COALESCE(c.failed, 0), 'CANCELED', COALESCE(c.canceled, 0), 'RUNNING', COALESCE(c.running, 0)) ORDER BY bars.b), '[]'),
    'statuses', '["COMPLETED", "FAILED", "CANCELED", "RUNNING"]'::json)
  FROM generate_series(CAST(floor(extract(epoch FROM since) / step) AS bigint) * step, CAST(ceil(extract(epoch FROM until) / step) AS bigint) * step - step, step) bars (b) LEFT JOIN counted c ON c.b = bars.b
$$;

-- The runs of a task over the time asked for.
CREATE FUNCTION runs_chart(environment text, of_task text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT zero_filled_chart(w.since, w.until, chart_step(w.since, w.until), ARRAY(SELECT ROW(chart_bar(r.created_at, chart_step(w.since, w.until)), run_status_group(r), count(*))::charted_runs FROM runs r
    WHERE r.environment_id = environment AND r.task = of_task AND r.created_at >= w.since AND r.created_at < w.until GROUP BY chart_bar(r.created_at, chart_step(w.since, w.until)), run_status_group(r)))
  FROM (SELECT GREATEST(s.since, now() - interval '5 years') AS since, LEAST(s.until, now()) AS until FROM asked_since(CASE WHEN COALESCE(asked ->> 'period', asked ->> 'from', asked ->> 'to') IS NULL THEN asked || '{"period": "7d"}' ELSE asked END) s) w
$$;

-- The runs of the last 24 hours of each task of a version, by hour and status; only the runs of `of_version` when it is named.
CREATE FUNCTION hourly_runs(environment text, worker text, of_version text DEFAULT NULL) RETURNS json LANGUAGE sql STABLE AS $$
  WITH hours AS (
    SELECT h FROM generate_series(date_trunc('hour', now(), 'UTC') - interval '23 hours', date_trunc('hour', now(), 'UTC'), interval '1 hour') h
  ), counted AS (
    SELECT r.task, date_trunc('hour', r.created_at, 'UTC') AS h, run_status(r) AS status, count(*) AS runs FROM runs r
    WHERE r.environment_id = environment AND r.created_at >= date_trunc('hour', now(), 'UTC') - interval '23 hours' AND (of_version IS NULL OR r.worker_id = worker) GROUP BY 1, 2, 3
  )
  SELECT COALESCE(json_object_agg(t.task, (SELECT json_agg(COALESCE((SELECT jsonb_object_agg(c.status, c.runs) FROM counted c WHERE c.task = t.task AND c.h = hours.h), '{}')
      || jsonb_build_object('date', iso(hours.h), 'total', (SELECT COALESCE(sum(c.runs), 0) FROM counted c WHERE c.task = t.task AND c.h = hours.h)) ORDER BY hours.h) FROM hours)), '{}')
  FROM worker_tasks t WHERE t.worker_id = worker
$$;

-- A task of the version that runs now, as its page shows it.
CREATE FUNCTION task_shown(environment text, wanted text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('slug', t.task, 'filePath', t.file_path, 'exportName', NULLIF(t.export_name, ''), 'description', NULL, 'triggerSource', trigger_source(t.trigger_source), 'createdAt', iso(w.created_at),
    'firstSeenAt', iso((SELECT min(o.created_at) FROM workers o JOIN environments oe ON oe.id = o.environment_id JOIN worker_tasks ot ON ot.worker_id = o.id AND ot.task = t.task WHERE oe.project_id = e.project_id)),
    'config', t.agent, 'workerVersion', w.version, 'queue', (SELECT json_build_object('friendlyId', q.id, 'name', q.name, 'concurrencyLimit', q.concurrency_limit, 'paused', q.paused) FROM queues q WHERE q.environment_id = environment AND q.name = t.queue),
    'machinePreset', COALESCE(t.machine, 'small-1x'), 'maxDurationInSeconds', t.max_duration_seconds, 'ttl', t.ttl,
    'retry', CASE WHEN t.retry IS NOT NULL THEN json_build_object('maxAttempts', t.retry -> 'maxAttempts', 'factor', t.retry -> 'factor', 'minTimeoutInMs', t.retry -> 'minTimeoutInMs', 'maxTimeoutInMs', t.retry -> 'maxTimeoutInMs', 'randomize', t.retry -> 'randomize') END,
    'hasPayloadSchema', false)
  FROM worker_tasks t JOIN workers w ON w.id = t.worker_id JOIN environments e ON e.id = w.environment_id WHERE t.worker_id = current_worker(environment) AND t.task = wanted
$$;

-- The page of a task: what it is, its queue, its runs and those waiting in its queue.
CREATE FUNCTION task_page(e environments, wanted text, asked jsonb) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('task', task_shown(e.id, wanted), 'currentVersion', current_version(e), 'alertsEnabled', false, 'canWriteTasks', true, 'canManageBilling', true, 'upgradeSessions', false, 'canWriteDeployments', false,
    'environmentId', e.id, 'queue', queue_row(q), 'queueFullName', q.name, 'queuedRunsPeriod', '30d', 'oldestQueuedAt', milliseconds(waiting.oldest), 'loadedAt', milliseconds(now()), 'environmentConcurrencyLimit', e.max_concurrency,
    'queueMetricIds', NULL, 'activity', runs_chart(e.id, wanted, asked), 'runList', runs_page(e.id, f.filters || jsonb_build_object('tasks', wanted), 25),
    'queuedRuns', CASE WHEN waiting.oldest IS NOT NULL THEN runs_page(e.id, jsonb_strip_nulls(jsonb_build_object('queues', q.name, 'statuses', 'PENDING', 'period', '30d', 'sc', asked -> 'sc')), 25) END)
  FROM (SELECT COALESCE(jsonb_object_agg(k, v), '{}') AS filters FROM jsonb_each(asked) a (k, v) WHERE k = ANY ('{period,from,to,versions,sc}') OR k = ANY ('{cursor,direction}') AND COALESCE(asked ->> 'tab', 'runs') = 'runs') f
  LEFT JOIN worker_tasks t ON t.worker_id = current_worker(e.id) AND t.task = wanted LEFT JOIN queues q ON q.environment_id = e.id AND q.name = t.queue
  LEFT JOIN LATERAL (SELECT min(r.created_at) AS oldest FROM runs r WHERE r.environment_id = e.id AND r.queue = q.name AND r.status = 'QUEUED' AND r.finished_at IS NULL) waiting ON true
$$;

-- Where the page of a task is, by its kind; the runs of one the current version no longer has.
CREATE FUNCTION task_path(environment text, wanted text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT environment_path(environment) || COALESCE((SELECT CASE trigger_source(t.trigger_source) WHEN 'SCHEDULED' THEN '/tasks/scheduled/' WHEN 'AGENT' THEN '/runs?tasks=' ELSE '/tasks/standard/' END || url_encoded(t.task)
    FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND t.task = wanted), '/runs?tasks=' || url_encoded(wanted) || '&rootOnly=false')
$$;

-- A schedule as the pages show it, before its times are worked out.
CREATE FUNCTION schedule_shown(s schedules, environment text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', substr(s.id, 7), 'type', s.type, 'friendlyId', s.id, 'taskIdentifier', s.task, 'deduplicationKey', s.key, 'userProvidedDeduplicationKey', s.own_key, 'cron', s.cron, 'cronDescription', s.description,
    'timezone', s.timezone, 'minimumWindowDurationSeconds', NULL, 'active', s.active, 'externalId', s.external_id, 'windowSeconds', s.window_seconds, 'windowPercent', s.window_percent, 'environmentId', environment,
    'changedAt', milliseconds((SELECT i.planned_from FROM schedule_instances i WHERE i.schedule_id = s.id AND i.environment_id = environment)),
    'environments', (SELECT json_agg(environment_choice(e, person) ORDER BY i.created_at, e.id) FROM schedule_instances i JOIN environments e ON e.id = i.environment_id WHERE i.schedule_id = s.id))
$$;

CREATE FUNCTION scheduled_tasks(environment text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT COALESCE(json_agg(t.task ORDER BY t.task), '[]') FROM worker_tasks t WHERE t.worker_id = current_worker(environment) AND trigger_source(t.trigger_source) = 'SCHEDULED'
$$;

-- One page of the schedules of a task in an environment.
CREATE FUNCTION schedules_page(e environments, of_task text, asked jsonb, person text) RETURNS json LANGUAGE sql STABLE AS $$
  WITH mine AS (
    SELECT s AS schedule, row_number() OVER (ORDER BY s.created_at DESC, s.id) AS place FROM schedules s JOIN schedule_instances i ON i.schedule_id = s.id AND i.environment_id = e.id WHERE s.task = of_task
  ), q AS (
    SELECT LEAST(GREATEST(CASE WHEN asked ->> 'page' ~ '^\d{1,6}$' THEN CAST(asked ->> 'page' AS integer) END, 1), GREATEST(ceil(count(*) / 25.0), 1)) AS page, count(*) AS count FROM mine
  )
  SELECT json_build_object('currentPage', q.page, 'totalPages', ceil(q.count / 25.0), 'totalCount', q.count,
    'schedules', COALESCE((SELECT json_agg(schedule_shown(m.schedule, e.id, person) ORDER BY m.place) FROM mine m WHERE m.place > (q.page - 1) * 25 AND m.place <= q.page * 25), '[]'),
    'possibleTasks', scheduled_tasks(e.id), 'hasFilters', true, 'limits', json_build_object('used', (SELECT count(*) FROM schedules s JOIN schedule_instances i ON i.schedule_id = s.id JOIN environments o ON o.id = i.environment_id
      WHERE s.project_id = e.project_id AND o.type <> 'DEVELOPMENT'), 'limit', 100000000),
    'canPurchaseSchedules', false, 'extraSchedules', 0, 'maxScheduleQuota', 0, 'planScheduleLimit', 100000000, 'schedulePricing', NULL, 'filters', json_build_object('tasks', json_build_array(of_task))) FROM q
$$;

-- What the form of a schedule starts with; no schedule for a new one.
CREATE FUNCTION schedule_form(e environments, wanted text, person text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('possibleTasks', scheduled_tasks(e.id), 'possibleEnvironments', environment_choices(e.project_id, person), 'showGenerateField', false,
    'newSchedulePolicy', CASE WHEN wanted IS NULL THEN json_build_object('defaultWindowDurationSeconds', NULL, 'minimumWindowDurationSeconds', NULL) END,
    'schedule', (SELECT CAST(schedule_shown(s, e.id, person) AS jsonb) || jsonb_build_object('generatorExpression', s.cron, 'windowDurationSeconds', s.window_seconds, 'windowPercentage', s.window_percent,
      'defaultWindowDurationSeconds', NULL, 'hasCapturedDefaultWindow', false) FROM find_schedule(e.id, wanted) s WHERE s.id IS NOT NULL))
$$;

-- Turns a schedule on or off, or deletes it, as its page asks; gives back why it did not.
CREATE FUNCTION manage_schedule(environment text, wanted text, asked text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  found schedules := find_schedule(environment, wanted);
BEGIN
  IF found.id IS NULL THEN RETURN json_build_object('problem', 'Schedule not found'); END IF;
  IF found.type = 'DECLARATIVE' THEN RETURN json_build_object('problem', CASE asked WHEN 'delete' THEN 'Cannot delete declarative schedules' ELSE 'Cannot enable/disable declarative schedules' END); END IF;
  IF asked = 'delete' THEN DELETE FROM schedules WHERE id = found.id;
  ELSE UPDATE schedules SET active = asked = 'enable' WHERE id = found.id; END IF;
  RETURN json_build_object('task', found.task);
END
$$;
