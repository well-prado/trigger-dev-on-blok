-- What the test page of one task shows. One that webhooks start is tried from its own page.
SELECT test_task(:environmentId, :task) AS found, CASE WHEN EXISTS (SELECT FROM worker_tasks t WHERE t.worker_id = current_worker(:environmentId) AND t.task = :task AND trigger_source(t.trigger_source) = 'WEBHOOK') THEN task_path(:environmentId, :task) || '?tab=console' END AS "goesTo"
