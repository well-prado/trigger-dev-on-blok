-- Notes the first time a project was used, once.
UPDATE projects p SET initialized_at = COALESCE(p.initialized_at, now()) FROM organizations o, organization_members m
WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL AND o.id = p.organization_id AND o.deleted_at IS NULL AND m.organization_id = o.id AND m.user_id = :userId
RETURNING p.id, iso(p.initialized_at) AS "initializedAt"
