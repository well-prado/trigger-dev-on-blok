-- The development environments the members of an organization lack.
SELECT m.project_id AS "projectId", m.member_id AS "memberId" FROM missing_dev_environments(:organizationId) m
