-- The branches an environment was deployed from.
SELECT COALESCE(json_agg(b.branch ORDER BY b.branch), '[]') AS branches FROM (SELECT DISTINCT d.git ->> 'commitRef' AS branch FROM deployments d WHERE d.environment_id = :environmentId AND d.git ->> 'commitRef' IS NOT NULL ORDER BY 1 LIMIT 200) b
