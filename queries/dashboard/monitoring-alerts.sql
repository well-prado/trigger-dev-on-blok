-- The alerts of an environment, with what happened to each since two days ago, in steps of two hours; `leads` where the page
-- sends to. Nothing without ClickHouse, which they ask.
SELECT CASE WHEN :store = 'clickhouse' AND t.leads IS NULL THEN monitoring_alerts_listed(:environmentId, t.since) END AS listed, milliseconds(t.since) AS since, t.leads
FROM (SELECT date_bin('2 hours', now(), to_timestamp(0)) - interval '46 hours' AS since,
  CASE WHEN :store = 'clickhouse' AND (CAST(:asked AS jsonb) @> '{"view":"channels"}' OR CAST(:asked AS jsonb) @> '{"modal":"channels"}')
    THEN CAST(:path AS text) || '/channels' || COALESCE((SELECT '?' || string_agg(url_encoded(key) || '=' || url_encoded(value), '&') FROM json_each_text(CAST(:asked AS json)) WHERE key NOT IN ('view', 'modal')), '') END AS leads) t
