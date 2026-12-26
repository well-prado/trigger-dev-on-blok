-- The project of an environment whose images have no place at the cloud yet.
SELECT p.external_ref AS name FROM environments e JOIN projects p ON p.id = e.project_id
WHERE e.id = :environmentId AND e.type <> 'DEVELOPMENT' AND NOT EXISTS (SELECT 1 FROM image_repositories i WHERE i.project_id = p.id)
