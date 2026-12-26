-- What the page of a prompt does to it, and the version it shows after: only what makes or removes a version moves the page.
WITH asked AS (
  SELECT said, said ->> 'intent' AS intent FROM (SELECT CAST(:said AS jsonb) AS said) s
), done AS (
  SELECT c.* FROM asked CROSS JOIN LATERAL change_prompt(:environmentId, :slug,
    CASE intent WHEN 'saveVersion' THEN 'override' WHEN 'updateOverride' THEN 'change' WHEN 'removeOverride' THEN 'remove' WHEN 'reactivateOverride' THEN 'reactivate' ELSE 'promote' END,
    said || jsonb_build_object('source', 'dashboard', 'textContent', CASE intent WHEN 'saveVersion' THEN COALESCE(said ->> 'textContent', '') ELSE said ->> 'textContent' END,
      'version', (SELECT v.version FROM prompt_versions v JOIN prompts p ON p.id = v.prompt_id WHERE p.environment_id = :environmentId AND p.slug = :slug AND v.id = said ->> 'versionId')), :userId) c
), shown AS (
  SELECT CASE intent WHEN 'saveVersion' THEN d.version WHEN 'removeOverride' THEN (SELECT v.version FROM prompt_versions v JOIN prompts p ON p.id = v.prompt_id WHERE p.environment_id = :environmentId AND p.slug = :slug AND 'current' = ANY (v.labels)) END AS version FROM asked, done d
)
SELECT d.missing, d.problem, CASE WHEN intent IN ('saveVersion', 'removeOverride') AND d.missing IS NULL AND d.problem IS NULL THEN
  CAST(:path AS text) || COALESCE((SELECT '?' || string_agg(url_encoded(key) || '=' || url_encoded(value), '&') FROM jsonb_each_text(CAST(:asked AS jsonb) - 'version' || jsonb_strip_nulls(jsonb_build_object('version', s.version)))), '') END AS path
FROM asked, done d, shown s
