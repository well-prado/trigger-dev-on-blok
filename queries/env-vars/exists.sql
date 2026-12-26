-- Whether the project has a variable of this name, in any environment.
SELECT v.name FROM environment_variables v
JOIN environments e ON e.project_id = v.project_id
WHERE e.id = :environmentId AND v.name = :name
LIMIT 1
