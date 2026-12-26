-- Changes what an organization asks of its people's second factor.
SELECT x.done -> 'toast' AS toast, x.done ->> 'redirectTo' AS "redirectTo" FROM (SELECT change_security(:organizationId, :userId, CAST(:token AS text), CAST(:said AS jsonb)) AS done OFFSET 0) x
