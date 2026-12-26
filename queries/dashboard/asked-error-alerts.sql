-- What the form of who is told of new errors asks for.
SELECT project AS "projectId", problem, channels FROM asked_error_alerts(:environmentId, CAST(:said AS jsonb))
