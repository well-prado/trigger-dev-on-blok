-- The environment of a key, and whose it is.
SELECT json_build_object('id', e.id, 'slug', e.slug, 'type', e.type, 'shortcode', e.slug, 'branchName', e.branch_name, 'paused', e.paused, 'archivedAt', iso(e.archived_at),
  'createdAt', iso(e.created_at), 'updatedAt', iso(e.created_at), 'project', json_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'externalRef', p.external_ref),
  'organization', json_build_object('id', o.id, 'slug', o.slug, 'title', o.title), 'userId', (SELECT user_id FROM organization_members m WHERE m.id = e.member_id)) AS environment
FROM environments e JOIN projects p ON p.id = e.project_id JOIN organizations o ON o.id = e.organization_id WHERE e.id = :environmentId
