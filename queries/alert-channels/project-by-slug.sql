-- The project a person has open, if it is one of theirs.
SELECT p.id FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL AND o.slug = :organization
JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId WHERE p.slug = :project AND p.deleted_at IS NULL
