-- The prompts of an environment, the last changed first, each with the model its next caller gets, and how often each was used in the last 24 hours.
SELECT json_build_object('prompts', COALESCE(json_agg(json_build_object('id', p.id, 'friendlyId', p.id, 'slug', p.slug, 'description', p.description, 'tags', p.tags,
    'defaultModel', COALESCE(o.model, c.model, p.model), 'currentVersion', CASE WHEN c.id IS NOT NULL THEN json_build_object('version', c.version) END,
    'overrideVersion', CASE WHEN o.id IS NOT NULL THEN json_build_object('version', o.version) END, 'hasOverride', o.id IS NOT NULL, 'updatedAt', iso(p.updated_at)) ORDER BY p.updated_at DESC, p.slug), '[]'),
  'sparklines', COALESCE(json_object_agg(p.slug, u.used) FILTER (WHERE p.slug IS NOT NULL), '{}')) AS page
FROM prompts p
LEFT JOIN prompt_versions c ON c.prompt_id = p.id AND 'current' = ANY (c.labels)
LEFT JOIN prompt_versions o ON o.prompt_id = p.id AND 'override' = ANY (o.labels)
CROSS JOIN LATERAL (
  SELECT json_agg((SELECT count(*) FROM llm_calls l WHERE l.environment_id = p.environment_id AND l.prompt_slug = p.slug AND l.started_at >= h AND l.started_at < h + interval '1 hour') ORDER BY h) AS used
  FROM generate_series(date_trunc('hour', now(), 'UTC') - interval '23 hours', date_trunc('hour', now(), 'UTC'), interval '1 hour') h
) u
WHERE p.environment_id = :environmentId
