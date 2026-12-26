-- Ends a deployment well, or says why not.
SELECT finalize_deployment(:environmentId, :id, :digest, CAST(:skipPromotion AS boolean) IS NOT TRUE) AS problem
