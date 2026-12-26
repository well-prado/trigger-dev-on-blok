-- The members of an organization and those invited to it.
SELECT t.shown -> 'members' AS members,
  (SELECT COALESCE(json_agg(CAST(i.value AS jsonb) #- '{inviter,avatarUrl}' ORDER BY i.ordinality), '[]') FROM json_array_elements(t.shown -> 'invites') WITH ORDINALITY i) AS invites
FROM team_shown(:organizationId, :userId) t (shown)
