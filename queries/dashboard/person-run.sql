-- A run of an organization the person belongs to, by its id alone.
SELECT r.id, r.environment_id AS "environmentId", e.project_id AS "projectId", e.type AS "environmentType", environment_path(e.id) AS path, is_locked_out(:userId) AS "isLockedOut" FROM runs r JOIN environments e ON e.id = r.environment_id
WHERE r.id = :id AND is_of_person(e.id, :userId)
