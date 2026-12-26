-- Makes an action over many runs, or says why not. The SDK would try a 429 again by itself, but a replay takes longer than that.
SELECT id, CASE problem WHEN 'too_many' THEN 429 WHEN 'region' THEN 400 ELSE 202 END AS status, CASE problem WHEN 'too_many' THEN 'false' END AS "shouldRetry",
  json_strip_nulls(json_build_object('id', id, 'error', message)) AS answer
FROM start_bulk_action(:environmentId, :action, CAST(:name AS text), CAST(:region AS text), CAST(:filter AS jsonb), NULL)
