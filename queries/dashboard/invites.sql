-- The invites that wait for a person.
SELECT COALESCE(json_agg(json_build_object('id', i.id, 'email', i.email, 'role', i.role, 'organizationId', o.id, 'createdAt', iso(i.created_at), 'updatedAt', iso(i.updated_at),
    'organization', json_build_object('id', o.id, 'slug', o.slug, 'title', o.title), 'inviter', team_person(i.inviter_id)) ORDER BY i.created_at), '[]') AS invites,
  CASE WHEN count(*) = 0 THEN '/' END AS "goesTo"
FROM invites_of(:userId) i JOIN organizations o ON o.id = i.organization_id
