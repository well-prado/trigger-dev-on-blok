-- Keeps how a project is built, when an owner or an admin asks: an empty field leaves it to be found out.
WITH kept AS (
  UPDATE projects p SET build_settings = json_strip_nulls(json_build_object(
    'triggerConfigFilePath', NULLIF(ltrim(btrim(CAST(:triggerConfigFilePath AS text)), '/'), ''),
    'installCommand', NULLIF(btrim(CAST(:installCommand AS text)), ''),
    'preBuildCommand', NULLIF(btrim(CAST(:preBuildCommand AS text)), '')))
  FROM environments e, organization_members m
  WHERE e.id = :environmentId AND p.id = e.project_id AND p.deleted_at IS NULL AND m.organization_id = p.organization_id AND m.user_id = :userId AND m.rights <> 'developer'
  RETURNING p.id
)
SELECT CASE WHEN EXISTS (SELECT FROM kept) THEN json_build_object('message', 'Build settings updated successfully', 'type', 'success')
  ELSE json_build_object('message', 'You don''t have permission to manage build settings', 'type', 'error') END AS toast
