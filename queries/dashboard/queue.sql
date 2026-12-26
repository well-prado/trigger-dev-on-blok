-- The page of one queue. No row: the environment has no such queue.
SELECT CAST(page AS jsonb) || jsonb_build_object('alertsEnabled', COALESCE(:store = 'clickhouse', false)) AS page FROM environments e CROSS JOIN LATERAL (SELECT queue_page(e, :queue, :period) AS page) p WHERE e.id = :environmentId AND page IS NOT NULL
