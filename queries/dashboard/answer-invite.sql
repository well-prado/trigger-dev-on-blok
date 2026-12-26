-- Accepts or declines an invite.
SELECT r ->> 'problem' AS problem, r ->> 'said' AS said, r ->> 'goesTo' AS "goesTo", r ->> 'organizationId' AS "organizationId" FROM answer_invite(:userId, :inviteId, :intent = 'accept') r
