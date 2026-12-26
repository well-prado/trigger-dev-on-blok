-- What each role may do, as migrations 0109 to 0111 hold them to it.
WITH permissions (place, name, "group", description, lowest) AS (VALUES
    (1, 'write:runs', 'Work', 'See, start, replay and cancel runs, and everything else inside a project: queues, schedules, deploys, variables and keys.', 'developer'),
    (2, 'create:projects', 'Work', 'Create projects.', 'developer'),
    (3, 'update:projects', 'Settings', 'Rename and delete projects, and choose their default region.', 'admin'),
    (4, 'update:organization', 'Settings', 'Rename the organization and change its picture.', 'admin'),
    (5, 'manage:mfa', 'Settings', 'Ask everyone for a second factor, or for a code before some actions.', 'owner'),
    (6, 'delete:organization', 'Settings', 'Delete the organization.', 'owner'),
    (7, 'invite:members', 'People', 'Invite people to a role at or below one''s own, and take invites back.', 'admin'),
    (8, 'manage:members', 'People', 'Change the role of members at or below one''s own, and remove them.', 'admin')
), roles (id, name) AS (VALUES ('owner', 'Owner'), ('admin', 'Admin'), ('developer', 'Developer'))
SELECT json_build_object('isUsingPlugin', false, 'assignableRoleIds', json_build_array('owner', 'admin', 'developer'),
  'systemRoles', (SELECT json_agg(json_build_object('id', id, 'name', name) ORDER BY rank_of(id) DESC) FROM roles),
  'allPermissions', (SELECT json_agg(json_build_object('name', p.name, 'group', p.group, 'description', p.description) ORDER BY p.place) FROM permissions p),
  'currentRoleName', (SELECT r.name FROM organization_members m JOIN roles r ON r.id = m.rights WHERE m.organization_id = :organizationId AND m.user_id = :userId),
  'roles', (SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'description', '', 'isSystem', true,
      'permissions', (SELECT json_agg(json_build_object('name', p.name, 'description', p.description) ORDER BY p.place) FROM permissions p WHERE rank_of(p.lowest) <= rank_of(r.id)))) FROM roles r)) AS page
