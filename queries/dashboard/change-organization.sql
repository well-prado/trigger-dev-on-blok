-- Renames an organization, changes its picture, or puts it away.
SELECT r -> 'problem' AS problem, CASE WHEN r ->> 'said' IS NOT NULL THEN json_build_object('message', r ->> 'said', 'type', 'success') END AS toast, COALESCE(r ->> 'goesTo', (SELECT format('/orgs/%s/settings', slug) FROM organizations WHERE id = :organizationId)) AS "goesTo"
FROM change_organization(:organizationId, :userId, CAST(:said AS jsonb)) r
