-- One queue, the keys that wait in it, and what to measure it by. No row when the environment has no such queue.
SELECT p.page -> 'queue' AS queue, p.page #> '{ckBreakdown,keys}' AS keys, p.page -> 'oldestQueuedAt' AS "oldestQueuedAt", ARRAY[p.page ->> 'fullName'] AS names, w."from", w."to"
FROM environments e CROSS JOIN LATERAL (SELECT queue_page(e, :queue, NULL) AS page) p CROSS JOIN LATERAL queue_window(jsonb_build_object('period', CAST(:period AS text)), NULL) w
WHERE e.id = :environmentId AND p.page IS NOT NULL
