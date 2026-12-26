-- The address of the list of variables, or null when there is something to show instead.
SELECT CASE WHEN COALESCE(CAST(:unless AS jsonb), 'null') = 'null' THEN environment_path(:environmentId) || '/environment-variables' END AS path
