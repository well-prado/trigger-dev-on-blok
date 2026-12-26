-- Keeps where the images of the project go. `repository` ends with the name of the project, which each deployment adds itself.
INSERT INTO image_repositories (project_id, cloud_id, registry)
SELECT e.project_id, :id, CAST(:host AS text) || '/' || regexp_replace(CAST(:repository AS text), '/[^/]+$', '') FROM environments e WHERE e.id = :environmentId
ON CONFLICT (project_id) DO NOTHING
