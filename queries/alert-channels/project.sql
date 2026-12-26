-- The project a person names, if it is one of theirs.
SELECT p.id FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
