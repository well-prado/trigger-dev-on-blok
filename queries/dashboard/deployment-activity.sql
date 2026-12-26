-- The deployments per day, or those of one day.
SELECT deployment_activity(:environmentId, known_timezone(:timezone), :day) AS activity
