-- What channels still tell by themselves; `away` is where the page sends to when none does.
SELECT CASE WHEN :store = 'clickhouse' THEN s.shown END AS shown, CASE WHEN :store = 'clickhouse' AND s.shown IS NOT NULL THEN NULL ELSE environment_path(:environmentId) || '/alerts' END AS away
FROM (SELECT old_alerts_shown(:projectId, :userId) AS shown) s
