-- The environment of a deployment of a project, by the short code in its address.
SELECT d.environment_id AS "environmentId" FROM deployments d JOIN environments e ON e.id = d.environment_id WHERE e.project_id = :projectId AND d.short_code = :code
