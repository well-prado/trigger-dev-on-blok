-- An environment, when it is of the project.
SELECT e.id FROM environments e WHERE e.id = :environmentId AND e.project_id = :projectId
