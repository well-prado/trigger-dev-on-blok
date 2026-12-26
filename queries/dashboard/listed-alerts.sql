-- The alerts of an environment under a window over them; `away` is where the page sends to when there are only channels.
SELECT CASE WHEN :store = 'clickhouse' THEN monitoring_alerts_listed(:environmentId, t.since) END AS listed, milliseconds(t.since) AS since, CASE WHEN :store = 'clickhouse' THEN NULL ELSE environment_path(:environmentId) || '/alerts' END AS away
FROM (SELECT date_bin('2 hours', now(), to_timestamp(0)) - interval '46 hours' AS since) t
