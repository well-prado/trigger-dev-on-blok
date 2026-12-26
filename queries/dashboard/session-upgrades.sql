-- The page of session upgrades. Development has no thresholds: its deployments are shown instead.
SELECT CASE WHEN e.type <> 'DEVELOPMENT' THEN session_upgrades_page(e.id, :userId) END AS page, CASE WHEN e.type = 'DEVELOPMENT' THEN environment_path(e.id) || '/deployments' END AS otherwise
FROM environments e WHERE e.id = :environmentId
