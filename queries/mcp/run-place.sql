-- Where the dashboard shows a run.
SELECT :origin || '/projects/v3/' || p.external_ref || '/runs/' || CAST(:id AS text) AS url
FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :environmentId
