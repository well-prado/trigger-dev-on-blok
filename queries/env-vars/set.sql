-- Gives variables their values in an environment. What the caller leaves out (null) stays as it was.
-- Development has no builds.
INSERT INTO environment_variables AS v (environment_id, name, project_id, sealed_value, is_secret, available_in_runs, available_in_builds)
SELECT e.id, n.name, e.project_id, s.value ->> 'ciphertext', COALESCE(CAST(:isSecret AS boolean), false),
  COALESCE(CAST(:inRuns AS boolean), true), e.type <> 'DEVELOPMENT' AND COALESCE(CAST(:inBuilds AS boolean), true)
FROM environments e
CROSS JOIN jsonb_array_elements_text(CAST(:names AS jsonb)) WITH ORDINALITY n (name, ord)
JOIN jsonb_array_elements(CAST(:sealed AS jsonb)) WITH ORDINALITY s (value, ord) USING (ord)
WHERE e.id = :environmentId
ON CONFLICT (environment_id, name) DO UPDATE SET sealed_value = excluded.sealed_value, updated_at = now(),
  is_secret = COALESCE(CAST(:isSecret AS boolean), v.is_secret),
  available_in_runs = COALESCE(CAST(:inRuns AS boolean), v.available_in_runs),
  available_in_builds = excluded.available_in_builds AND COALESCE(CAST(:inBuilds AS boolean), v.available_in_builds)
