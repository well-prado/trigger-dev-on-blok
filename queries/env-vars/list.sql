-- The variables of an environment, still sealed; one of them when a name is given. A branch has those of the environment
-- above too, and its own win. `aad` is what each was sealed for.
SELECT name, sealed, aad, "isSecret", "inRuns", "inBuilds" FROM (
  SELECT DISTINCT ON (v.name) v.name, v.sealed_value AS sealed, v.environment_id || '/' || v.name AS aad, v.is_secret AS "isSecret", v.available_in_runs AS "inRuns", v.available_in_builds AS "inBuilds", v.created_at
  FROM environments e JOIN environment_variables v ON v.environment_id IN (e.id, e.parent_id)
  WHERE e.id = :environmentId AND (CAST(:name AS text) IS NULL OR v.name = :name)
  ORDER BY v.name, v.environment_id = e.id DESC
) found
ORDER BY created_at, name
