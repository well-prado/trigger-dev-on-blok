-- Gives a member another role; says why when it may not be.
SELECT problem, problem IS NULL AS ok FROM change_role(:organizationId, :userId, :memberUserId, :role) problem
