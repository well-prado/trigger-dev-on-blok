-- What the test form asks for: a list with the run to start, or an empty one when it is about templates.
SELECT CASE WHEN :action IN ('run-standard', 'run-scheduled') THEN '[1]'::json ELSE '[]' END AS runs,
  CASE WHEN e.archived_at IS NOT NULL AND :action LIKE 'run-%' THEN 'Can''t run a test on an archived environment' END AS problem
FROM environments e WHERE e.id = :environmentId
