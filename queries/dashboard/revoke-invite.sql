-- Takes an invite back.
DELETE FROM organization_invites i USING organizations o, managed_invite(:inviteId, :userId) m
WHERE i.id = m.id AND o.id = i.organization_id RETURNING i.email, format('/orgs/%s/settings/team', o.slug) AS "goesTo"
