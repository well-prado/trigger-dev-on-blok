-- One page of the runs of an environment, newest first; a page asked for with `before` comes oldest first, as on
-- the official server. `items` are read one past the page to know if there is another, in the order of the index: numbering what
-- was `asked` before cutting it would read every run there is.
WITH asked AS NOT MATERIALIZED (
  SELECT r.id, r.created_at, r.finished_at FROM runs r
  WHERE r.environment_id = :environmentId AND r.created_at >= CAST(:from AS timestamptz)
    -- In a CASE, whose share Postgres takes for a half: it takes each OR for next to nothing, and would sort all there is.
    AND CASE WHEN (CAST(:to AS timestamptz) IS NULL OR r.created_at <= CAST(:to AS timestamptz))
      AND (CAST(:statuses AS jsonb) IS NULL OR r.status IN (SELECT jsonb_array_elements_text(CAST(:statuses AS jsonb))))
      AND (CAST(:tasks AS jsonb) IS NULL OR r.task IN (SELECT jsonb_array_elements_text(CAST(:tasks AS jsonb))))
      AND (CAST(:tags AS jsonb) IS NULL OR r.tags && ARRAY(SELECT jsonb_array_elements_text(CAST(:tags AS jsonb))))
      AND (CAST(:queues AS jsonb) IS NULL OR r.queue IN (SELECT jsonb_array_elements_text(CAST(:queues AS jsonb))))
      AND (CAST(:machines AS jsonb) IS NULL OR r.machine IN (SELECT jsonb_array_elements_text(CAST(:machines AS jsonb))))
      AND (CAST(:regions AS jsonb) IS NULL OR COALESCE(r.region, r.environment_id) IN (SELECT jsonb_array_elements_text(CAST(:regions AS jsonb))))
      AND (CAST(:versions AS jsonb) IS NULL OR r.locked_version IN (SELECT jsonb_array_elements_text(CAST(:versions AS jsonb))))
      AND (CAST(:fingerprint AS text) IS NULL OR r.error_fingerprint = :fingerprint)
      AND (CAST(:bulkAction AS text) IS NULL OR r.bulk_actions @> ARRAY[CAST(:bulkAction AS text)])
      AND (CAST(:batchId AS text) IS NULL OR r.batch_id = :batchId)
      AND (CAST(:scheduleId AS text) IS NULL OR r.schedule_id = :scheduleId)
      AND (CAST(:isTest AS boolean) IS NULL OR r.is_test = CAST(:isTest AS boolean))
    THEN true ELSE false END
), items AS (
  -- Few runs have not ended, and an index holds them alone. Of these three, one is read.
  SELECT id, created_at, row_number() OVER () AS place FROM (
    SELECT id, created_at FROM asked WHERE NOT CAST(:backward AS boolean) AND finished_at IS NULL AND COALESCE(CAST(:statuses AS jsonb) <@ '["PENDING_VERSION", "DELAYED", "QUEUED", "DEQUEUED", "EXECUTING", "WAITING"]', false)
      AND (CAST(:cursorId AS text) IS NULL OR (created_at, id) < (CAST(:cursorAt AS timestamptz), :cursorId))
    ORDER BY created_at DESC, id DESC LIMIT CAST(:size AS integer) + 1) open
  UNION ALL
  SELECT id, created_at, row_number() OVER () FROM (
    SELECT id, created_at FROM asked WHERE NOT CAST(:backward AS boolean) AND NOT COALESCE(CAST(:statuses AS jsonb) <@ '["PENDING_VERSION", "DELAYED", "QUEUED", "DEQUEUED", "EXECUTING", "WAITING"]', false)
      AND (CAST(:cursorId AS text) IS NULL OR (created_at, id) < (CAST(:cursorAt AS timestamptz), :cursorId))
    ORDER BY created_at DESC, id DESC LIMIT CAST(:size AS integer) + 1) newer
  UNION ALL
  SELECT id, created_at, row_number() OVER () FROM (
    SELECT id, created_at FROM asked WHERE CAST(:backward AS boolean) AND (CAST(:cursorId AS text) IS NULL OR (created_at, id) > (CAST(:cursorAt AS timestamptz), :cursorId))
    ORDER BY created_at, id LIMIT CAST(:size AS integer) + 1) older
), page AS (
  SELECT id, created_at, place, encode(convert_to(CAST(created_at AT TIME ZONE 'UTC' AS text) || 'Z ' || id, 'UTF8'), 'base64') AS cursor FROM items WHERE place <= CAST(:size AS integer)
), ends AS (
  SELECT (SELECT count(*) FROM items) > CAST(:size AS integer) AS more,
    (SELECT cursor FROM page ORDER BY created_at DESC, id DESC LIMIT 1) AS first,
    (SELECT cursor FROM page ORDER BY created_at, id LIMIT 1) AS last
)
SELECT CAST(json_build_object('data', COALESCE((
      SELECT json_agg(run_listed(r, e.slug, CAST(:version AS text)) ORDER BY p.place) FROM page p JOIN runs r USING (id) JOIN environments e ON e.id = r.environment_id
    ), '[]'), 'pagination', json_strip_nulls(json_build_object(
      'next', CASE WHEN more OR CAST(:backward AS boolean) THEN translate(last, E'\n', '') END,
      'previous', CASE WHEN (CAST(:backward AS boolean) AND more) OR (NOT CAST(:backward AS boolean) AND CAST(:cursorId AS text) IS NOT NULL) THEN translate(first, E'\n', '') END)),
    'appliedFilters', CAST(:applied AS json)) AS text) AS page
FROM ends
