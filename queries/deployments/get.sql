-- One deployment as the API shows it, with the tasks of its worker once it was indexed.
SELECT CAST(joined_members(
  json_build_object('id', d.id, 'status', d.status, 'contentHash', d.content_hash, 'shortCode', d.short_code, 'version', d.version, 'imageReference', d.image_reference,
    'imagePlatform', d.image_platform, 'supportsMachineImages', true, 'commitSHA', d.git ->> 'commitSha', 'createdAt', iso(d.created_at),
    'externalBuildData', json_build_object('buildId', '-', 'projectId', '-', 'buildToken', '-'), 'errorData', d.error, 'canceledReason', d.canceled_reason),
  present_members(json_build_object('externalId', d.external_id, 'worker', CASE WHEN w.id IS NOT NULL THEN json_build_object('id', w.id, 'version', w.version, 'tasks', (
    SELECT COALESCE(json_agg(json_build_object('id', 'task_' || md5(t.worker_id || '/' || t.task), 'slug', t.task, 'filePath', t.file_path, 'exportName', COALESCE(t.export_name, '@deprecated')) ORDER BY t.task), '[]')
    FROM worker_tasks t WHERE t.worker_id = w.id)) END))) AS text) AS deployment
FROM deployments d LEFT JOIN workers w ON w.id = d.worker_id
WHERE d.environment_id = :environmentId AND d.id = :id
