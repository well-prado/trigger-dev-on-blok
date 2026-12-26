-- Where a short address of a run or a deployment leads, for a person who may see it.
SELECT environment_path(f.environment) || f.rest AS path FROM (
  SELECT r.environment_id AS environment, '/runs/' || r.id || '?span=' || r.span_id AS rest FROM runs r JOIN environments e ON e.id = r.environment_id JOIN projects p ON p.id = e.project_id
  WHERE :kind = 'run' AND r.id = :id AND :project IN (p.external_ref, p.slug)
  UNION ALL
  SELECT d.environment_id, '/deployments/' || d.short_code FROM deployments d JOIN environments e ON e.id = d.environment_id JOIN projects p ON p.id = e.project_id
  WHERE :kind = 'deployment' AND (d.id = :id OR d.short_code = :id AND (p.external_ref = :project OR p.slug = :project))
) f WHERE is_of_person(f.environment, :userId) LIMIT 1
