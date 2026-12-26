-- What a change to a project does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, btrim(CAST(:value AS text)) AS value),
p AS (
  SELECT p.*, o.title, m.rights, g.name AS region FROM projects p JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL JOIN organization_members m ON m.organization_id = o.id AND m.user_id = :userId
  LEFT JOIN worker_groups g ON g.id = p.default_group_id WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
)
SELECT CASE WHEN p.id IS NULL THEN 'Project not found, or already deleted. Use list_projects to see your projects'
    WHEN p.rights = 'developer' THEN 'Not authorized: your role in this organization does not allow manage on project'
    WHEN a.action = 'rename' AND length(a.value) NOT BETWEEN 3 AND 50 THEN 'A project name must be 3 to 50 characters'
    WHEN a.action = 'rename' AND a.value = p.name THEN 'The project already has this name'
    WHEN a.action = 'region' AND NOT EXISTS (SELECT 1 FROM worker_groups g WHERE g.name = a.value AND NOT g.hidden) THEN format('Region %s is not available to this project. list_regions lists the regions you can use', to_json(a.value))
    WHEN a.action = 'region' AND p.region = a.value THEN format('Region %s is already the project''s default region', to_json(a.value)) END AS problem,
  CASE a.action WHEN 'rename' THEN format(E'Rename project %s to %s in organization %s.\nIts ref and slug do not change, so its dashboard URLs, API keys and trigger.config.ts keep working.', to_json(p.name), to_json(a.value), to_json(p.title))
    WHEN 'region' THEN format(E'Change the project''s default region from %s to %s.\nRuns triggered from now on in deployed environments without their own region run there; runs already triggered keep theirs.', COALESCE(CAST(to_json(p.region) AS text), 'none'), to_json(a.value))
    ELSE format(E'Delete project %s (%s) in organization %s.\nThis cannot be undone. Its API keys stop working, its %s active schedules stop, and its runs and deployments can no longer be opened.', to_json(p.name), p.external_ref, to_json(p.title),
      (SELECT count(*) FROM schedules s WHERE s.project_id = p.id AND s.active)) END AS note,
  COALESCE(p.id, '') AS id
FROM asked a LEFT JOIN p ON true
