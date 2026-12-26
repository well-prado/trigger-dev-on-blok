-- Invites people to an organization, and gives the letters to send.
SELECT r ->> 'problem' AS problem, COALESCE(r -> 'sent', '[]') AS sent, CASE WHEN CAST(:mail AS boolean) THEN r ->> 'said' ELSE 'Invited. This server sends no email, so tell them to sign in to accept.' END AS said, o.title AS organization, person_name(:userId) AS inviter, format('/orgs/%s/settings/team', o.slug) AS "goesTo"
FROM organizations o CROSS JOIN LATERAL invite_people(o.id, :userId, CAST(:emails AS json), :role) r WHERE o.id = :organizationId
