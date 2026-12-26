-- Takes a member out of an organization, or lets them leave.
SELECT r ->> 'problem' AS problem, r ->> 'said' AS said, r ->> 'goesTo' AS "goesTo" FROM remove_member(:organizationId, :userId, :memberId) r
