-- Ends a deployment well, and tells it as an event for the CLI.
SELECT 'event: ' || CASE WHEN problem IS NULL THEN 'complete' ELSE 'error' END || E'\ndata: '
  || CAST(CASE WHEN problem IS NULL THEN json_build_object('id', CAST(:id AS text)) ELSE json_build_object('error', problem) END AS text) || E'\n\n' AS event
FROM finalize_deployment(:environmentId, :id, :digest, CAST(:skipPromotion AS boolean) IS NOT TRUE) AS problem
