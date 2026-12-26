-- A page of runs read in the order of the index (environment, newest first). It numbered every run of the environment before it cut the
-- page, so each page took longer the more runs there were: 270 ms with 200,000.
CREATE OR REPLACE FUNCTION runs_page(environment text, asked jsonb, size integer) RETURNS json LANGUAGE sql STABLE AS $$
  WITH q AS (
    SELECT COALESCE(asked ->> 'direction' = 'backward', false) AS backward, asked ? 'sc' AS with_data
  ), edge AS (
    SELECT c.created_at, c.id FROM runs c WHERE c.id = asked ->> 'cursor' AND c.environment_id = environment
  ), items AS (
    SELECT id, created_at, row_number() OVER () AS place FROM (
      SELECT r.id, r.created_at FROM runs_asked(environment, asked) r
      WHERE NOT (SELECT backward FROM q) AND (NULLIF(asked ->> 'cursor', '') IS NULL OR (r.created_at, r.id) < (SELECT created_at, id FROM edge))
      ORDER BY r.created_at DESC, r.id DESC LIMIT size + 1) newer
    UNION ALL
    SELECT id, created_at, row_number() OVER () FROM (
      SELECT r.id, r.created_at FROM runs_asked(environment, asked) r
      WHERE (SELECT backward FROM q) AND (NULLIF(asked ->> 'cursor', '') IS NULL OR (r.created_at, r.id) > (SELECT created_at, id FROM edge))
      ORDER BY r.created_at, r.id LIMIT size + 1) older
  ), page AS (
    SELECT * FROM items WHERE place <= size
  )
  SELECT json_build_object(
    'runs', COALESCE((SELECT json_agg(run_row(r, e, with_data) ORDER BY r.created_at DESC, r.id DESC) FROM page JOIN runs r USING (id) JOIN environments e ON e.id = r.environment_id), '[]'),
    'pagination', cursors(asked, (SELECT count(*) FROM items), size, (SELECT id FROM page ORDER BY created_at DESC, id DESC LIMIT 1), (SELECT id FROM page ORDER BY created_at, id LIMIT 1)),
    'possibleTasks', possible_tasks(environment), 'bulkActions', recent_bulk_actions(environment, NULLIF(asked ->> 'bulkId', '')),
    'filters', json_build_object('tasks', COALESCE(asked_list(asked, 'tasks'), '{}'), 'versions', COALESCE(asked_list(asked, 'versions'), '{}'),
      'statuses', COALESCE(asked_list(asked, 'statuses'), '{}'), 'bufferKeys', COALESCE(asked_list(asked, 'bufferKey'), '{}'),
      'from', iso(read_date(NULLIF(asked ->> 'from', ''))), 'to', iso(read_date(NULLIF(asked ->> 'to', ''))),
      'period', COALESCE(NULLIF(asked ->> 'period', ''), CASE WHEN COALESCE(NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL THEN '7d' END),
      'isDefaultPeriod', COALESCE(NULLIF(asked ->> 'period', ''), NULLIF(asked ->> 'from', ''), NULLIF(asked ->> 'to', '')) IS NULL AND asked_list(asked, 'runId') IS NULL),
    'hasFilters', EXISTS (SELECT 1 FROM jsonb_each_text(asked) f WHERE f.value <> '' AND f.value <> '[]' AND (f.key = ANY (
      '{tasks,versions,statuses,bulkId,bufferKey,scheduleId,tags,batchId,runId,queues,regions,machines,errorId,sources,period,from,to}') OR f.key = 'rootOnly' AND f.value = 'true')),
    'hasAnyRuns', EXISTS (SELECT 1 FROM runs r WHERE r.environment_id = environment))
  FROM q
$$;
