-- Says what a group of errors is now. Always one row; its error is null when there is no such group.
WITH done AS MATERIALIZED (SELECT change_error_group(:environmentId, :errorId, :state, CAST(:userId AS text), CAST(:said AS json)) AS error)
SELECT CAST(error AS text) AS error FROM done
