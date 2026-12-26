-- What the page of models shows of their use: by everyone in the last 7 days, and in this environment in the time asked for, with a small chart of each.
WITH q AS (
  SELECT since, LEAST(until, now()) AS until, w.width FROM (SELECT CAST(:asked AS jsonb) AS asked) a,
    asked_since(CASE WHEN COALESCE(asked ->> 'period', asked ->> 'from', asked ->> 'to') IS NULL THEN asked || '{"period": "7d"}' ELSE asked END) s,
    -- Between 24 and 52 bars, whatever the time.
    LATERAL (SELECT min(width) AS width FROM (VALUES (3600, 120), (10800, 300), (21600, 900), (86400, 3600), (259200, 7200), (604800, 21600), (1209600, 43200), (2592000, 86400), (7776000, 259200), (1e12, 604800)) AS steps (most, width)
      WHERE extract(epoch FROM LEAST(until, now()) - GREATEST(since, now() - interval '365 days')) <= most) w
), mine AS (
  SELECT l.*, floor(extract(epoch FROM l.started_at) / q.width) AS bar FROM q JOIN llm_calls l ON l.environment_id = :environmentId AND l.started_at BETWEEN q.since AND q.until AND l.model <> ''
), used AS (
  SELECT model, min(system) AS system, count(*) AS calls, sum(cost) AS cost, sum(total_tokens) AS tokens, round(CAST(avg(first_chunk_ms) AS numeric), 1) AS first_chunk, round(CAST(avg(tokens_per_second) AS numeric), 1) AS speed,
    sum(input_tokens) AS input, sum(cached_tokens) AS cached, sum(cached_cost) AS cached_cost FROM mine GROUP BY model ORDER BY calls DESC, model LIMIT 100
), bars AS (
  SELECT generate_series(floor(extract(epoch FROM GREATEST(since, now() - interval '365 days')) / width), floor(extract(epoch FROM until) / width)) AS bar FROM q
), counted AS (
  SELECT model, bar, count(*) AS calls, sum(total_tokens) AS tokens FROM mine GROUP BY model, bar
), drawn AS (
  SELECT u.model, json_agg(COALESCE(c.calls, 0) ORDER BY b.bar) AS calls, json_agg(COALESCE(c.tokens, 0) ORDER BY b.bar) AS tokens FROM used u CROSS JOIN bars b LEFT JOIN counted c ON c.model = u.model AND c.bar = b.bar GROUP BY u.model
), popular AS (
  SELECT model, system, count(*) AS calls, sum(cost) AS cost, percentile_cont(0.5) WITHIN GROUP (ORDER BY first_chunk_ms) AS first_chunk FROM llm_calls WHERE started_at >= now() - interval '7 days' GROUP BY model, system ORDER BY calls DESC, model LIMIT 50
)
SELECT (SELECT COALESCE(json_agg(json_build_object('responseModel', model, 'genAiSystem', system, 'callCount', calls, 'totalCost', cost, 'ttfcP50', first_chunk) ORDER BY calls DESC, model), '[]') FROM popular) AS popular,
  (SELECT COALESCE(json_agg(json_build_object('responseModel', model, 'genAiSystem', system, 'calls', calls, 'totalCost', cost, 'totalTokens', tokens, 'avgTtfc', first_chunk, 'avgTps', speed, 'inputTokens', input,
    'cachedReadTokens', cached, 'cachedReadCost', cached_cost) ORDER BY calls DESC, model), '[]') FROM used) AS mine,
  json_build_object('calls', (SELECT COALESCE(json_object_agg(model, calls), '{}') FROM drawn), 'tokens', (SELECT COALESCE(json_object_agg(model, tokens), '{}') FROM drawn),
    'bucketIntervalMs', q.width * 1000, 'bucketStartMs', (SELECT min(bar) FROM bars) * q.width * 1000) AS sparklines
FROM q
