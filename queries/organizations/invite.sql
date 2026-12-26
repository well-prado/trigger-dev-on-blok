-- Invites people to an organization, and gives the letters to send. Who joins this way is an admin, as in the original.
SELECT CASE WHEN r -> 'members' IS NULL THEN r ->> 'problem' END AS problem, COALESCE(r -> 'sent', '[]') AS sent, COALESCE(r -> 'members', '[]') AS members, COALESCE(r -> 'waiting', '[]') AS waiting,
  (SELECT COALESCE(json_agg(json_build_object('id', s -> 'id', 'email', s -> 'email')), '[]') FROM json_array_elements(r -> 'sent') s) AS invited, CASE WHEN r -> 'sent' IS NULL THEN '200' ELSE '201' END AS status,
  o.title AS organization, person_name(:userId) AS inviter
FROM organizations o CROSS JOIN LATERAL invite_people(o.id, :userId, CAST(:emails AS json), 'admin') r WHERE o.id = :organizationId
