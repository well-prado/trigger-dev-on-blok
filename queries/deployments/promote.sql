-- Makes a version current. Always one row: the deployment, with the skew thresholds that going back cleared, or why it did not change.
WITH done AS MATERIALIZED (SELECT promote_deployment(:environmentId, :version, CAST(:allowRollbacks AS text) IS NOT DISTINCT FROM 'true') AS problem),
cleared AS MATERIALIZED (SELECT problem, CASE WHEN problem IS NULL THEN clear_skew_thresholds_above(:environmentId, :version) END AS thresholds FROM done)
SELECT problem, CAST(present_members(json_build_object('id', d.id, 'version', d.version, 'shortCode', d.short_code, 'skewProtectionThresholdCleared', thresholds)) AS text) AS shown,
  sign_threshold_changes(:environmentId, :caller, :credential)
FROM cleared LEFT JOIN deployments d ON d.environment_id = :environmentId AND d.version = :version
