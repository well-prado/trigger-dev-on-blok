-- What making a branch, or putting one away, does, in the words its person approves, or why it cannot be done. Always one row.
SELECT CASE WHEN root.type NOT IN ('PREVIEW', 'DEVELOPMENT') OR root.parent_id IS NOT NULL THEN 'This environment has no branches. Use preview or dev'
    WHEN branch_refusal(n.name) IS NOT NULL THEN branch_refusal(n.name)
    WHEN :action = 'create' AND b.id IS NOT NULL THEN format('Branch %s already exists. Archive it with archive_branch to create a new one with the same name', to_json(n.name))
    WHEN :action = 'archive' AND b.id IS NULL THEN format('Branch %s was not found, or is archived already. Use list_branches to see the branches in this environment', to_json(n.name)) END AS problem,
  CASE :action WHEN 'create' THEN format(E'Create %s branch %s.\nIt is a new environment with its own API keys (not shown), its own runs and no deployments yet.', lower(root.type), to_json(n.name))
    ELSE format(E'Archive %s branch %s (%s).\nThis permanently makes the branch read-only and cannot be undone: its API keys stop working, its schedules stop, and no run can be triggered in it. Its past runs stay visible.', lower(root.type), to_json(n.name), b.id) END AS note,
  root.project_id AS "projectId", CASE root.type WHEN 'DEVELOPMENT' THEN 'development' ELSE 'preview' END AS kind, n.name, COALESCE(b.id, '') AS id
FROM environments root CROSS JOIN (SELECT COALESCE(git_branch(btrim(:branchName)), '') AS name) n
LEFT JOIN environments b ON b.parent_id = root.id AND b.branch_name = n.name AND b.archived_at IS NULL
WHERE root.id = :environmentId
