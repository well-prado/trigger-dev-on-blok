-- An environment of an organization the person belongs to, by its id alone.
SELECT e.id, e.type, e.project_id AS "projectId", e.organization_id AS "organizationId", environment_path(e.id) AS path, is_locked_out(:userId) AS "isLockedOut" FROM environments e WHERE e.id = :id AND is_of_person(e.id, :userId)
