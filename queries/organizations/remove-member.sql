-- Takes a member out of an organization, and says who it was.
SELECT CASE r ->> 'problem' WHEN 'Member not found' THEN 'Member not found in this organization' ELSE r ->> 'problem' END AS problem, m.id, json_build_object('id', p -> 'id', 'name', p -> 'name', 'email', p -> 'email') AS person
FROM (SELECT remove_member(:organizationId, :userId, :memberId) AS r) done LEFT JOIN organization_members m ON m.id = :memberId AND m.organization_id = :organizationId LEFT JOIN LATERAL team_person(m.user_id) p ON true
