-- An invite about to be sent again.
UPDATE organization_invites i SET updated_at = now() FROM organizations o, managed_invite(:inviteId, :userId) m
WHERE i.id = m.id AND o.id = i.organization_id
RETURNING i.email, i.token, o.title AS organization, person_name(:userId) AS inviter, format('/orgs/%s/settings/team', o.slug) AS "goesTo"
