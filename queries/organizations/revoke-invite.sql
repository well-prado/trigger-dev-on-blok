-- Takes an invite of an organization back.
DELETE FROM organization_invites i USING managed_invite(:inviteId, :userId) m WHERE i.id = m.id AND i.organization_id = :organizationId RETURNING i.id, i.email
