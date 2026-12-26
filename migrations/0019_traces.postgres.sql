-- The spans of a trace: those of its runs, read from the runs themselves, and what their code did. `ending` says how a run
-- ended. A span may have more than one row: a first, partial one, its end, and rows that only add events to it.
CREATE VIEW trace_spans AS
  SELECT r.environment_id, r.trace_id, r.span_id, r.parent_span_id AS parent_id, r.id AS run_id, r.task, 'SERVER' AS kind, 'TRACE' AS level, r.task AS message,
    nanoseconds(r.created_at) AS started_ns, COALESCE(nanoseconds(r.finished_at) - nanoseconds(r.created_at), 0) AS duration_ns,
    r.finished_at IS NULL AS is_partial, r.finished_at IS NOT NULL AND r.status <> 'COMPLETED' AS is_error, r.finished_at IS NOT NULL AND r.status = 'CANCELED' AS is_cancelled,
    CAST(NULL AS integer) AS attempt, CAST(NULL AS json) AS properties, CAST(NULL AS json) AS style, CAST(NULL AS json) AS events,
    CASE WHEN r.finished_at IS NOT NULL AND r.status <> 'COMPLETED' THEN json_build_object('status', r.status, 'error', r.error, 'time', iso(r.finished_at)) END AS ending
  FROM runs r
  UNION ALL
  SELECT e.environment_id, e.trace_id, e.span_id, e.parent_id, CASE WHEN w.ended THEN e.waiting ELSE e.run_id END, r.task, e.kind, e.level, CASE WHEN w.ended THEN r.task ELSE e.message END,
    e.started_ns, CASE WHEN w.ended THEN nanoseconds(r.finished_at) - e.started_ns ELSE e.duration_ns END,
    e.is_partial AND NOT w.ended, CASE WHEN w.ended THEN r.status <> 'COMPLETED' ELSE e.is_error END, false,
    e.attempt, e.properties, e.style, e.events, NULL
  FROM run_events e LEFT JOIN runs r ON r.id = e.run_id
  CROSS JOIN LATERAL (SELECT e.is_partial AND e.waits_for IS NOT NULL AND r.finished_at IS NOT NULL AS ended) w;

CREATE FUNCTION span_message(s trace_spans) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('spanId', s.span_id, 'parentId', s.parent_id, 'runId', s.run_id, 'task', s.task, 'kind', s.kind, 'level', s.level, 'message', s.message,
    'startedNs', CAST(s.started_ns AS text), 'durationNs', s.duration_ns, 'isPartial', s.is_partial, 'isError', s.is_error, 'isCancelled', s.is_cancelled,
    'attempt', s.attempt, 'properties', s.properties, 'style', s.style, 'events', s.events, 'ending', s.ending)
$$;

-- Whether a run is another or was started under it, at any depth.
CREATE FUNCTION run_is_within(run text, other text) RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up AS (
    SELECT r.id, r.parent_id, r.depth FROM runs r WHERE r.id = run
    UNION ALL
    SELECT p.id, p.parent_id, p.depth FROM up JOIN runs p ON p.id = up.parent_id WHERE up.id <> other AND p.depth < up.depth
  )
  SELECT EXISTS (SELECT FROM up WHERE id = other)
$$;

-- Keeps what the exporters sent. The run says whose it is, so a span of a run or of a trace that is not here is left out.
CREATE FUNCTION store_run_events(rows json) RETURNS integer LANGUAGE sql AS $$
  WITH stored AS (
    INSERT INTO run_events (environment_id, trace_id, span_id, parent_id, run_id, kind, level, message, started_ns, duration_ns, is_partial, is_error, attempt, properties, style, events)
    SELECT r.environment_id, e."traceId", e."spanId", e."parentId", r.id, e.kind, e.level, e.message, e."startedNs", e."durationNs", e."isPartial", e."isError", e.attempt, e.properties, e.style, e.events
    FROM json_to_recordset(rows) AS e ("traceId" text, "spanId" text, "parentId" text, "runId" text, kind text, level text, message text, "startedNs" bigint, "durationNs" bigint,
      "isPartial" boolean, "isError" boolean, attempt integer, properties json, style json, events json)
    JOIN runs r ON r.id = e."runId" AND r.trace_id = e."traceId"
    RETURNING 1
  )
  SELECT CAST(count(*) AS integer) FROM stored
$$;

-- Makes the tables of the next days and drops those past `days`. Gives up on a lock it cannot have soon: the next call tries again.
CREATE FUNCTION keep_run_events(days integer) RETURNS integer LANGUAGE plpgsql SET lock_timeout = '5s' SET timezone = 'UTC' AS $$
DECLARE
  day date;
  old record;
  dropped integer := 0;
BEGIN
  FOR day IN SELECT CAST(d AS date) FROM generate_series(current_date, current_date + 2, interval '1 day') d LOOP
    BEGIN
      EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF run_events FOR VALUES FROM (%L) TO (%L)',
        'run_events_' || to_char(day, 'YYYYMMDD'), CAST(day AS timestamptz), CAST(day + 1 AS timestamptz));
    EXCEPTION WHEN check_violation THEN
      -- The app was stopped for days and events of this one came first: it stays in run_events_other.
      NULL;
    END;
  END LOOP;
  FOR old IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = CAST('run_events' AS regclass) AND c.relname ~ '^run_events_\d{8}$' AND to_date(right(c.relname, 8), 'YYYYMMDD') < current_date - days LOOP
    EXECUTE format('DROP TABLE %I', old.relname);
    dropped := dropped + 1;
  END LOOP;
  DELETE FROM run_events_other WHERE created_at < current_date - days;
  RETURN dropped;
END
$$;
SELECT keep_run_events(7);
