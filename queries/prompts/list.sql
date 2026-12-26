-- The prompts of an environment, the last deployed first, each with the model its next caller gets.
SELECT p.slug, p.id AS "friendlyId", p.description, p.tags, COALESCE(o.model, c.model, p.model) AS "defaultModel", c.version AS "currentVersion", o.id IS NOT NULL AS "hasOverride", iso(p.updated_at) AS "updatedAt"
FROM prompts p
LEFT JOIN prompt_versions c ON c.prompt_id = p.id AND 'current' = ANY (c.labels)
LEFT JOIN prompt_versions o ON o.prompt_id = p.id AND 'override' = ANY (o.labels)
WHERE p.environment_id = :environmentId ORDER BY p.updated_at DESC, p.slug
