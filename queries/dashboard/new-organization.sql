-- What the form of a new organization starts with.
SELECT json_build_object('hasOrganizations', EXISTS (SELECT 1 FROM organization_members m JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL WHERE m.user_id = :userId)) AS page
