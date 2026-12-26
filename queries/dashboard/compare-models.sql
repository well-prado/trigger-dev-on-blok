-- Two to four models side by side, as everyone used them in the last 7 days.
WITH asked AS (
  SELECT array_agg(name ORDER BY place) AS names FROM (SELECT name, row_number() OVER () AS place FROM unnest(string_to_array(COALESCE(CAST(:asked AS jsonb) ->> 'models', ''), ',')) AS name WHERE name <> '' LIMIT 4) n
), used AS (
  SELECT l.model, l.system, count(*) AS calls, sum(l.input_tokens) AS input, sum(l.output_tokens) AS output, sum(l.cost) AS cost,
    percentile_cont(ARRAY[0.5, 0.9]) WITHIN GROUP (ORDER BY l.first_chunk_ms) AS first_chunk, percentile_cont(ARRAY[0.5, 0.9]) WITHIN GROUP (ORDER BY l.tokens_per_second) AS speed
  FROM asked JOIN llm_calls l ON l.model = ANY (names) AND cardinality(names) > 1 AND l.started_at >= now() - interval '7 days' GROUP BY l.model, l.system
)
SELECT json_build_object('models', COALESCE(to_json(names), '[]'), 'comparison', (SELECT COALESCE(json_agg(json_build_object('responseModel', model, 'genAiSystem', system, 'callCount', calls, 'totalInputTokens', input,
  'totalOutputTokens', output, 'totalCost', cost, 'ttfcP50', first_chunk[1], 'ttfcP90', first_chunk[2], 'tpsP50', speed[1], 'tpsP90', speed[2]) ORDER BY calls DESC, model), '[]') FROM used)) AS page
FROM asked
