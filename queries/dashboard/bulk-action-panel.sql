-- What the panel that makes an action over many runs shows: how many runs its filters find, and where a replay can send them.
SELECT json_build_object('filters', f.filters || jsonb_strip_nulls(jsonb_build_object('taskKinds', f.filters -> 'sources')), 'mode', CASE a.asked ->> 'mode' WHEN 'selected' THEN 'selected' ELSE 'filter' END, 'action', CASE a.asked ->> 'action' WHEN 'replay' THEN 'replay' ELSE 'cancel' END,
  'count', CASE WHEN unread_filter(a.asked) IS NULL THEN (SELECT count(*) FROM runs_asked(e.id, a.asked)) ELSE 0 END, 'ignoredFilters', '[]'::json, 'regions', project_regions(e.project_id),
  'replayEnvironments', choices.shown, 'replayVersionsEnvironmentId', t.id, 'replayCurrentVersion', CASE WHEN t.id IS NOT NULL THEN current_version(t) END,
  'replayVersions', COALESCE((SELECT json_agg(v.version ORDER BY v.created_at DESC) FROM (SELECT version, created_at FROM workers w WHERE w.environment_id = t.id AND t.type <> 'DEVELOPMENT' ORDER BY created_at DESC LIMIT 20) v), '[]'),
  -- Going to another environment, how many have a task its version now lacks.
  'replayMissing', CASE WHEN t.id <> e.id AND t.type <> 'DEVELOPMENT' THEN CASE WHEN a.asked ->> 'mode' = 'selected'
    THEN CASE WHEN cardinality(asked_list(a.asked, 'replayRunIds')) <= 250 THEN (SELECT count(*) FROM runs r WHERE r.environment_id = e.id AND r.id = ANY (asked_list(a.asked, 'replayRunIds')) AND NOT EXISTS (SELECT 1 FROM worker_tasks w WHERE w.worker_id = current_worker(t.id) AND w.task = r.task)) END
    ELSE (SELECT count(*) FROM runs_asked(e.id, a.asked) r WHERE NOT EXISTS (SELECT 1 FROM worker_tasks w WHERE w.worker_id = current_worker(t.id) AND w.task = r.task)) END END,
  'canCreateBulkAction', true) AS panel
FROM environments e CROSS JOIN (SELECT CAST(:asked AS jsonb) AS asked) a CROSS JOIN LATERAL (SELECT CASE WHEN unread_filter(a.asked) IS NULL THEN runs_filters(a.asked) ELSE '{}' END AS filters) f
CROSS JOIN LATERAL (SELECT environment_choices(e.project_id, :userId) AS shown) choices
LEFT JOIN environments t ON t.id = COALESCE(NULLIF(a.asked ->> 'replayEnvironment', ''), e.id) AND EXISTS (SELECT 1 FROM json_array_elements(choices.shown) c WHERE c ->> 'id' = t.id)
WHERE e.id = :environmentId
