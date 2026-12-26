-- The names of the variables of a project, never what they hold: where each is set, and which of the environments it is not set in. A branch has
-- those of the environment above it, so it is named only where it sets its own.
WITH shown AS (
  SELECT e.*, CASE e.type WHEN 'DEVELOPMENT' THEN 'dev' WHEN 'STAGING' THEN 'staging' WHEN 'PREVIEW' THEN 'preview' ELSE 'prod' END AS kind,
    array_position('{DEVELOPMENT,STAGING,PREVIEW,PRODUCTION}', e.type) AS place
  FROM projects p JOIN organization_members m ON m.organization_id = p.organization_id AND m.user_id = :userId
  CROSS JOIN LATERAL variable_environments(p.id, :userId) e WHERE p.external_ref = :projectRef AND p.deleted_at IS NULL
), named AS (
  SELECT DISTINCT v.name COLLATE "C" AS name FROM environment_variables v JOIN shown e ON e.id = v.environment_id
), page AS (
  SELECT n.name FROM named n ORDER BY n.name OFFSET COALESCE(CAST(:offset AS integer), 0) LIMIT COALESCE(CAST(:limit AS integer), 100)
)
SELECT EXISTS (SELECT FROM shown) AS "isFound", (SELECT CAST(count(*) AS integer) FROM named) AS total,
  CASE WHEN COALESCE(CAST(:offset AS integer), 0) + (SELECT count(*) FROM page) < (SELECT count(*) FROM named) THEN CAST(COALESCE(CAST(:offset AS integer), 0) + (SELECT count(*) FROM page) AS integer) END AS "nextOffset",
  (SELECT COALESCE(json_agg(json_build_object('name', n.name,
    'setIn', (SELECT json_agg(json_strip_nulls(json_build_object('environment', e.kind, 'branch', e.branch_name, 'isSecret', NULLIF(v.is_secret, false),
        'availableIn', CASE WHEN e.type <> 'DEVELOPMENT' AND v.available_in_runs <> v.available_in_builds THEN CASE WHEN v.available_in_runs THEN 'runs only' ELSE 'builds only' END END)) ORDER BY e.parent_id IS NOT NULL, e.place, e.branch_name)
      FROM environment_variables v JOIN shown e ON e.id = v.environment_id WHERE v.name = n.name),
    'notSetIn', (SELECT COALESCE(json_agg(e.kind ORDER BY e.place), '[]') FROM shown e WHERE e.parent_id IS NULL AND NOT EXISTS (SELECT FROM environment_variables v WHERE v.environment_id = e.id AND v.name = n.name))
  ) ORDER BY n.name), '[]') FROM page n) AS variables
