-- A deployment and where its image goes.
SELECT d.ended_at IS NOT NULL AS over, i.cloud_id AS repository, regexp_replace(d.image_reference, ':[^:/]+$', '') AS uri
FROM deployments d JOIN environments e ON e.id = d.environment_id LEFT JOIN image_repositories i ON i.project_id = e.project_id AND starts_with(d.image_reference, i.registry || '/')
WHERE d.environment_id = :environmentId AND d.id = :id
