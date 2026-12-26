-- Says what a group of errors of one task is now.
WITH done AS MATERIALIZED (SELECT change_error_group(:environmentId, :errorId, :state, :userId, CAST(:said AS json), CAST(:task AS text)) AS error)
SELECT error ->> 'taskIdentifier' AS task FROM done
