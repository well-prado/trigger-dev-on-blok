-- Errors: runs that failed for the same reason are one group. The reason is told by a fingerprint, the same one the
-- official server gives, so a group keeps its id. Groups are counted from the runs themselves, so there is no second table
-- that many failing runs would wait on, and nothing to keep in step.

-- A message without what changes from run to run. In the collation "C", as \y and \d mean there what they mean in JavaScript.
CREATE FUNCTION error_pattern(message text) RETURNS text LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  said text COLLATE "C" := message;
BEGIN
  said := regexp_replace(said, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<uuid>', 'gi');
  said := regexp_replace(said, 'run_[a-zA-Z0-9]+', '<run-id>', 'g');
  said := regexp_replace(said, '\y[a-z]+_[a-zA-Z0-9]{8,}\y', '<id>', 'g');
  said := regexp_replace(said, '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?', '<timestamp>', 'g');
  said := regexp_replace(said, '\y\d{10,13}\y', '<timestamp>', 'g');
  said := regexp_replace(said, 'https?://[^\s]+', '<url>', 'g');
  said := regexp_replace(said, '\y\d{4,}\y', '<id>', 'g');
  said := regexp_replace(said, '(?:/[^/\s]+){2,}', '<path>', 'g');
  said := regexp_replace(said, '[A-Z]:\\(?:[^\\]+\\)+[^\\]+', '<path>', 'g');
  said := regexp_replace(said, '\y[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\y', '<email>', 'g');
  said := regexp_replace(said, '0x[0-9a-fA-F]{8,}', '<addr>', 'g');
  said := regexp_replace(said, '"[^"]{20,}"', '"<string>"', 'g');
  RETURN regexp_replace(said, '''[^'']{20,}''', '''<string>''', 'g');
END $$;

CREATE FUNCTION error_fingerprint(error json) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT left(encode(sha256(convert_to(COALESCE(NULLIF(error ->> 'type', ''), NULLIF(error ->> 'name', ''), 'Error') || ':'
    || error_pattern(COALESCE(NULLIF(error ->> 'message', ''), NULLIF(error ->> 'name', ''), error ->> 'raw', '')) || ':', 'UTF8')), 'hex'), 16)
$$;

ALTER TABLE runs ADD COLUMN error_fingerprint text COLLATE "C" GENERATED ALWAYS AS (
  CASE WHEN error IS NOT NULL AND status IN ('FAILED', 'CRASHED', 'SYSTEM_FAILURE', 'TIMED_OUT') THEN error_fingerprint(error) END) STORED;
CREATE INDEX runs_failed ON runs (environment_id, finished_at) INCLUDE (error_fingerprint, task, locked_version) WHERE error_fingerprint IS NOT NULL;
CREATE INDEX runs_failed_alike ON runs (environment_id, error_fingerprint, task, finished_at) WHERE error_fingerprint IS NOT NULL;

-- What a person said about a group. One nobody touched has no row, and is unresolved.
CREATE TABLE error_groups (
  environment_id text NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
  task text NOT NULL,
  fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'unresolved' CHECK (status IN ('unresolved', 'resolved', 'ignored')),
  resolved_at timestamptz,
  resolved_in_version text,
  resolved_by text,
  ignored_at timestamptz,
  ignored_until timestamptz,
  ignored_reason text,
  ignored_by text,
  -- It opens again above this many a minute, or after this many more than it had when it was ignored.
  ignored_until_rate double precision,
  ignored_until_total bigint,
  ignored_at_count bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, fingerprint, task)
);

CREATE FUNCTION error_name(e json) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(NULLIF(e ->> 'name', ''), NULLIF(e ->> 'code', ''), 'Error')
$$;
CREATE FUNCTION error_message(e json) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(NULLIF(left(e ->> 'message', 500), ''), NULLIF(e ->> 'name', ''), NULLIF(left(e ->> 'raw', 500), ''), 'Unknown error')
$$;

-- Where a page ends, for the caller to hand back; one it made up is as if none was sent.
CREATE FUNCTION write_cursor(place json) RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT translate(encode(convert_to(CAST(place AS text), 'UTF8'), 'base64'), E'\n', '')
$$;
CREATE FUNCTION read_cursor(text) RETURNS json LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  RETURN CAST(convert_from(decode($1, 'base64'), 'UTF8') AS json);
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END $$;

-- One page of the groups of an environment, the most frequent first; `asked` is the query string. Counts are of the time
-- asked for, whole minutes of at most 30 days; when it was seen first and last is of all time and of every task.
CREATE FUNCTION error_groups_page(environment text, asked json) RETURNS json LANGUAGE plpgsql STABLE AS $$
DECLARE
  size integer := COALESCE(NULLIF(asked ->> 'page[size]', ''), '25');
  tasks text[] := string_to_array(NULLIF(asked ->> 'filter[taskIdentifier]', ''), ',');
  versions text[] := string_to_array(NULLIF(asked ->> 'filter[version]', ''), ',');
  states text[] := string_to_array(NULLIF(asked ->> 'filter[status]', ''), ',');
  words text := lower(trim(COALESCE(asked ->> 'filter[search]', '')));
  backward boolean := COALESCE(asked ->> 'page[before]', '') <> '';
  mark json := read_cursor(COALESCE(NULLIF(asked ->> 'page[before]', ''), asked ->> 'page[after]'));
  until_time timestamptz := now();
  since timestamptz;
  wrong text;
  page json;
BEGIN
  IF size NOT BETWEEN 1 AND 100 THEN RETURN json_build_object('problem', 'page[size]: It must be a whole number from 1 to 100'); END IF;
  SELECT string_agg(state, ', ') INTO wrong FROM unnest(states) state WHERE state NOT IN ('unresolved', 'resolved', 'ignored');
  IF wrong IS NOT NULL THEN RETURN json_build_object('problem', format('filter[status]: Invalid status values: %s. Allowed: unresolved, resolved, ignored.', wrong)); END IF;
  -- A period wins over dates.
  since := now() - read_period(asked ->> 'filter[period]');
  IF since IS NULL THEN
    since := COALESCE(read_date(NULLIF(asked ->> 'filter[from]', '')), now() - interval '1 day');
    until_time := COALESCE(read_date(NULLIF(asked ->> 'filter[to]', '')), now());
  END IF;
  since := date_trunc('minute', GREATEST(since, now() - interval '30 days'));
  until_time := date_trunc('minute', until_time) + interval '1 minute';

  WITH counted AS (
    SELECT r.error_fingerprint AS fingerprint, r.task, count(*) AS count
    FROM runs r
    WHERE r.environment_id = environment AND r.error_fingerprint IS NOT NULL AND r.finished_at >= since AND r.finished_at < until_time
      AND (tasks IS NULL OR r.task = ANY (tasks)) AND (versions IS NULL OR r.locked_version = ANY (versions))
    GROUP BY 1, 2
  ), items AS (
    SELECT c.*, c.task COLLATE "C" AS name, COALESCE(g.status, 'unresolved') AS status, g.resolved_at, g.ignored_until, last.error,
      row_number() OVER (ORDER BY CASE WHEN backward THEN c.count END, CASE WHEN backward THEN c.fingerprint END, CASE WHEN backward THEN c.task COLLATE "C" END,
        c.count DESC, c.fingerprint DESC, c.task COLLATE "C" DESC) AS place
    FROM counted c
    LEFT JOIN error_groups g ON g.environment_id = environment AND g.fingerprint = c.fingerprint AND g.task = c.task
    CROSS JOIN LATERAL (
      SELECT r.error FROM runs r WHERE r.environment_id = environment AND r.error_fingerprint = c.fingerprint AND r.task = c.task ORDER BY r.finished_at DESC LIMIT 1
    ) last
    WHERE (states IS NULL OR COALESCE(g.status, 'unresolved') = ANY (states))
      AND (words = '' OR position(words IN lower(error_name(last.error))) > 0 OR position(words IN lower(error_message(last.error))) > 0)
      AND (mark IS NULL
        OR (NOT backward AND (c.count, c.fingerprint, c.task COLLATE "C") < (CAST(mark ->> 0 AS bigint), mark ->> 1, mark ->> 2))
        OR (backward AND (c.count, c.fingerprint, c.task COLLATE "C") > (CAST(mark ->> 0 AS bigint), mark ->> 1, mark ->> 2)))
    ORDER BY place LIMIT size + 1
  ), shown AS (
    SELECT *, (SELECT count(*) FROM items) > size AS more, write_cursor(json_build_array(count, fingerprint, task)) AS cursor FROM items WHERE place <= size
  )
  SELECT json_build_object(
    'data', COALESCE(json_agg(json_build_object('id', 'error_' || fingerprint, 'fingerprint', fingerprint, 'taskIdentifier', task, 'errorType', error_name(error),
      'errorMessage', error_message(error), 'status', status, 'count', count, 'firstSeen', iso(seen.first), 'lastSeen', iso(seen.last), 'resolvedAt', iso(resolved_at),
      'ignoredUntil', iso(ignored_until)) ORDER BY count DESC, fingerprint DESC, name DESC), '[]'),
    'pagination', json_strip_nulls(json_build_object(
      'next', CASE WHEN backward OR bool_or(more) THEN (array_agg(cursor ORDER BY count, fingerprint, name))[1] END,
      'previous', CASE WHEN (backward AND bool_or(more)) OR (NOT backward AND mark IS NOT NULL) THEN (array_agg(cursor ORDER BY count DESC, fingerprint DESC, name DESC))[1] END)))
  INTO page
  FROM shown CROSS JOIN LATERAL (
    SELECT min(r.finished_at) AS first, max(r.finished_at) AS last FROM runs r WHERE r.environment_id = environment AND r.error_fingerprint = shown.fingerprint
  ) seen;
  RETURN page;
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RETURN json_build_object('problem', 'The query is not right: ' || SQLERRM);
END $$;

-- A group in full, or null when no run of the environment failed that way. One error of two tasks is told by the task that failed last.
CREATE FUNCTION error_group_details(environment text, error_id text) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', 'error_' || last.error_fingerprint, 'fingerprint', last.error_fingerprint, 'taskIdentifier', last.task, 'errorType', error_name(last.error),
    'errorMessage', error_message(last.error), 'count', seen.count, 'firstSeen', iso(seen.first), 'lastSeen', iso(seen.last),
    'affectedVersions', COALESCE((SELECT json_agg(version ORDER BY version_order(version) DESC) FROM (
      SELECT locked_version AS version FROM runs r WHERE r.environment_id = environment AND r.error_fingerprint = last.error_fingerprint AND locked_version IS NOT NULL
      GROUP BY 1 ORDER BY version_order(locked_version) DESC LIMIT 5) versions), '[]'),
    'status', COALESCE(g.status, 'unresolved'), 'resolvedAt', iso(g.resolved_at), 'resolvedInVersion', g.resolved_in_version, 'resolvedBy', g.resolved_by,
    'ignoredAt', iso(g.ignored_at), 'ignoredUntil', iso(g.ignored_until), 'ignoredReason', g.ignored_reason, 'ignoredByUserId', g.ignored_by,
    'ignoredUntilOccurrenceRate', g.ignored_until_rate, 'ignoredUntilTotalOccurrences', g.ignored_until_total)
  FROM (
    SELECT * FROM runs WHERE environment_id = environment AND error_fingerprint = regexp_replace(error_id, '^error_', '') ORDER BY finished_at DESC LIMIT 1
  ) last
  CROSS JOIN LATERAL (
    SELECT count(*) AS count, min(finished_at) AS first, max(finished_at) AS last FROM runs r
    WHERE r.environment_id = environment AND r.error_fingerprint = last.error_fingerprint AND r.task = last.task
  ) seen
  LEFT JOIN error_groups g ON g.environment_id = environment AND g.fingerprint = last.error_fingerprint AND g.task = last.task
$$;

-- Says a group is resolved, ignored or open again, and gives it back; null when there is none. What was said before is forgotten.
CREATE FUNCTION change_error_group(environment text, error_id text, state text, by_whom text, said json) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  found json := error_group_details(environment, error_id);
BEGIN
  IF found IS NULL THEN RETURN NULL; END IF;
  INSERT INTO error_groups (environment_id, task, fingerprint, status, resolved_at, resolved_in_version, resolved_by,
    ignored_at, ignored_until, ignored_reason, ignored_by, ignored_until_rate, ignored_until_total, ignored_at_count)
  SELECT environment, found ->> 'taskIdentifier', found ->> 'fingerprint', state,
    CASE WHEN resolved THEN now() END, CASE WHEN resolved THEN said ->> 'resolvedInVersion' END, CASE WHEN resolved THEN by_whom END,
    CASE WHEN ignored THEN now() END, CASE WHEN ignored THEN now() + CAST(said ->> 'duration' AS double precision) * interval '1 millisecond' END,
    CASE WHEN ignored THEN said ->> 'reason' END, CASE WHEN ignored THEN by_whom END, CASE WHEN ignored THEN CAST(said ->> 'occurrenceRate' AS double precision) END,
    CASE WHEN ignored THEN CAST(said ->> 'totalOccurrences' AS bigint) END,
    CASE WHEN ignored AND said ->> 'totalOccurrences' IS NOT NULL THEN CAST(found ->> 'count' AS bigint) END
  FROM (SELECT state = 'resolved' AS resolved, state = 'ignored' AS ignored) is_now
  ON CONFLICT (environment_id, fingerprint, task) DO UPDATE SET status = EXCLUDED.status, resolved_at = EXCLUDED.resolved_at, resolved_in_version = EXCLUDED.resolved_in_version,
    resolved_by = EXCLUDED.resolved_by, ignored_at = EXCLUDED.ignored_at, ignored_until = EXCLUDED.ignored_until, ignored_reason = EXCLUDED.ignored_reason,
    ignored_by = EXCLUDED.ignored_by, ignored_until_rate = EXCLUDED.ignored_until_rate, ignored_until_total = EXCLUDED.ignored_until_total,
    ignored_at_count = EXCLUDED.ignored_at_count, updated_at = now();
  RETURN error_group_details(environment, error_id);
END $$;
