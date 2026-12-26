-- How many runs each environment of the project executes at once.
SELECT environment_limits(:environmentId, :userId) AS page
