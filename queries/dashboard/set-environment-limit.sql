-- Sets how many runs an environment executes at once; `problem` says why not.
SELECT set_environment_limit(:environmentId, :userId, :target, CAST(:amount AS integer), CAST(NULLIF(CAST(:most AS text), '') AS integer)) AS problem
