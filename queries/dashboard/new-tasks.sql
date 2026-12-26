-- What the page of tasks is told: a version of the project made since it last looked, in any environment. Its first look says from when.
SELECT CASE WHEN :since IS NULL THEN json_build_array(json_build_object('id', iso(now()), 'event', 'ping', 'data', iso(now())))
  WHEN w.made IS NULL THEN '[]' ELSE json_build_array(json_build_object('id', iso(w.made), 'data', iso(w.made))) END AS events
FROM (SELECT max(w.created_at) AS made FROM workers w JOIN environments e ON e.id = w.environment_id
  WHERE e.project_id = (SELECT project_id FROM environments WHERE id = :environmentId) AND date_trunc('milliseconds', w.created_at) > CAST(:since AS timestamptz)) w
