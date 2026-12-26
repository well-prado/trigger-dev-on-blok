-- How an environment used a model in the last 7 days, and the tasks that spent the most on it.
WITH mine AS (
  SELECT * FROM llm_calls WHERE environment_id = :environmentId AND model = :model AND started_at >= now() - interval '7 days'
)
SELECT json_build_object('totalCalls', count(*), 'totalCost', COALESCE(sum(cost), 0), 'totalInputTokens', COALESCE(sum(input_tokens), 0), 'totalOutputTokens', COALESCE(sum(output_tokens), 0),
  'avgTtfc', COALESCE(round(CAST(avg(first_chunk_ms) AS numeric), 1), 0), 'avgTps', COALESCE(round(CAST(avg(tokens_per_second) AS numeric), 1), 0),
  'taskBreakdown', (SELECT COALESCE(json_agg(json_build_object('taskIdentifier', task, 'calls', calls, 'cost', cost) ORDER BY cost DESC, task), '[]')
    FROM (SELECT task, count(*) AS calls, sum(cost) AS cost FROM mine GROUP BY task ORDER BY cost DESC, task LIMIT 20) t)) AS metrics
FROM mine
