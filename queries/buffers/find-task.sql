-- When a window of the task closes, in the current version of the code, and how much its environment has waiting.
SELECT t.task IS NOT NULL AS "isKnown", t.buffer, held.windows, held.items
FROM environments e LEFT JOIN worker_tasks t ON t.worker_id = worker_for(e.id, NULL) AND t.task = :task
CROSS JOIN LATERAL (SELECT CAST(count(*) AS integer) AS windows, CAST(COALESCE(sum(items), 0) AS integer) AS items FROM buffer_windows WHERE environment_id = e.id) held
WHERE e.id = :environmentId
