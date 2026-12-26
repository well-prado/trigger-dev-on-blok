-- The page of a deployment, with the variables its build synced and may not read.
SELECT joined_members(deployment_page(d, CAST(:asked AS jsonb), :userId), json_build_object('syncSkippedVariables', NULLIF(d.skipped_variables, '{}'))) AS page
FROM deployments d WHERE d.environment_id = :environmentId AND d.short_code = :code
