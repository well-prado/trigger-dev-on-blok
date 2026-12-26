-- Starts a deployment. Always one row: what was made, or why nothing was.
SELECT CAST(answer AS text) AS made, answer ->> 'problem' AS problem, answer ->> 'version' AS version
FROM start_deployment(:environmentId, COALESCE(CAST(:registry AS text), (SELECT i.registry FROM image_repositories i JOIN environments e ON e.project_id = i.project_id WHERE e.id = :environmentId)),
  CAST(:options AS jsonb), COALESCE(NULLIF(CAST(:platform AS text), ''), 'linux/amd64')) AS answer
