-- A schedule of a task with its runs of the last 31 days; `path` is the page of its task.
SELECT schedule_shown(s, e.id, :userId) AS schedule, runs_page(e.id, jsonb_build_object('scheduleId', s.id, 'period', '31d'), 25) -> 'runs' AS runs, milliseconds(now()) AS "loadedAt", task_path(e.id, s.task) AS path
FROM environments e CROSS JOIN LATERAL find_schedule(e.id, :id) s WHERE e.id = :environmentId AND s.id IS NOT NULL AND (CAST(:task AS text) IS NULL OR s.task = :task)
