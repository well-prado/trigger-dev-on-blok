-- Gives a project of the person another name.
UPDATE projects p SET name = btrim(:name) FROM organizations o JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
WHERE o.id = p.organization_id AND o.deleted_at IS NULL AND p.external_ref = :projectRef AND p.deleted_at IS NULL
RETURNING p.id, p.name
