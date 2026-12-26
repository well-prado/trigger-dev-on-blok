-- A project the person may see, by its id.
SELECT p.id, p.organization_id AS "organizationId", is_locked_out(:userId) AS "isLockedOut" FROM projects p WHERE p.id = :id AND EXISTS (SELECT 1 FROM environments e WHERE e.project_id = p.id AND is_of_person(e.id, :userId))
