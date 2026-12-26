-- What a dashboard that comes with the server can be filtered by: only of the filters it has.
WITH mine AS (
  SELECT * FROM llm_calls WHERE environment_id = :environmentId
), has AS (
  SELECT asked_list(jsonb_build_object('filters', CAST(:filters AS jsonb)), 'filters') AS filters
)
SELECT possible_tasks(:environmentId) AS tasks,
  (SELECT COALESCE(json_agg(json_build_object('model', model, 'system', system) ORDER BY model COLLATE "C"), '[]') FROM (SELECT model, min(system) AS system FROM mine WHERE model <> '' GROUP BY model) m WHERE 'models' = ANY (has.filters)) AS models,
  (SELECT COALESCE(json_agg(DISTINCT prompt_slug), '[]') FROM mine WHERE prompt_slug <> '' AND 'prompts' = ANY (has.filters)) AS prompts,
  (SELECT COALESCE(json_agg(DISTINCT operation), '[]') FROM mine WHERE operation <> '' AND 'operations' = ANY (has.filters)) AS operations,
  (SELECT COALESCE(json_agg(DISTINCT system), '[]') FROM mine WHERE system <> '' AND 'providers' = ANY (has.filters)) AS providers
FROM has
