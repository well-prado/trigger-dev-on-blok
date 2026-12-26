-- The environment of the address, when the person may see it.
SELECT id, type, slug, project_id AS "projectId", organization_id AS "organizationId", is_locked_out(:userId) AS "isLockedOut" FROM dashboard_environment(:userId, :organization, :project, :environment)
