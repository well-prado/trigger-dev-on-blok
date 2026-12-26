-- Makes a deployment current, or stops one that is being made.
WITH done AS MATERIALIZED (SELECT manage_deployment(:environmentId, :code, :action) AS told)
SELECT told ->> 'said' AS said, told ->> 'problem' AS problem, sign_threshold_changes(:environmentId, :userId, NULL) FROM done
