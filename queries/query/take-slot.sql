-- A place among the questions a project may ask at a time (null when none is left), and what the question is limited to.
SELECT take_question_slot(e.project_id, CAST(:most AS integer)) AS slot,
  json_build_object('id', e.id, 'slug', e.slug, 'projectId', e.project_id, 'projectRef', p.external_ref, 'organizationId', e.organization_id) AS environment
FROM environments e JOIN projects p ON p.id = e.project_id WHERE e.id = :environmentId
