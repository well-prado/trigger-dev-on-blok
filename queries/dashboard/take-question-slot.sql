-- A place among the questions a project may ask at a time (null when none is left; widgets have places of their own),
-- the environment asked about, and the names of what a wider question looks at.
SELECT take_question_slot(CASE WHEN CAST(:lane AS text) = 'user' THEN '' ELSE CAST(:lane AS text) || ':' END || e.project_id, CAST(:most AS integer)) AS slot,
  json_build_object('id', e.id, 'slug', e.slug, 'projectId', e.project_id, 'projectRef', p.external_ref, 'organizationId', e.organization_id) AS environment,
  CASE WHEN CAST(:scope AS text) IN ('project', 'organization') THEN json_build_object(
    'project', (SELECT json_object_agg(o.id, o.external_ref) FROM projects o WHERE o.organization_id = e.organization_id AND (:scope = 'organization' OR o.id = e.project_id)),
    'environment', (SELECT json_object_agg(o.id, o.slug) FROM environments o WHERE o.organization_id = e.organization_id AND (:scope = 'organization' OR o.project_id = e.project_id))) END AS names
FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :environmentId
