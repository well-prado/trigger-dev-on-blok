-- What the form of a new project starts with.
SELECT json_build_object('organization', json_build_object('id', o.id, 'title', o.title, 'slug', o.slug, 'projectsCount', (SELECT count(*) FROM projects p WHERE p.organization_id = o.id AND p.deleted_at IS NULL), 'isActivated', true),
  'defaultVersion', COALESCE(CAST(:asked AS json) ->> 'version', 'v2'), 'message', CAST(:asked AS json) ->> 'message') AS page
FROM organizations o WHERE o.id = :organizationId
