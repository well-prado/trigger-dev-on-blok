-- Puts an organization away with its projects.
SELECT change_organization(o.id, :userId, jsonb_build_object('action', 'delete', 'organizationSlug', o.slug)) -> 'problem' ->> 'message' AS problem FROM organizations o WHERE o.id = :organizationId
