-- A prompt with its last 50 versions, and what the calls made with it can be filtered by; no row when there is no such prompt.
SELECT json_build_object('id', p.id, 'friendlyId', p.id, 'slug', p.slug, 'description', p.description, 'tags', p.tags, 'defaultModel', p.model, 'defaultConfig', p.config, 'variableSchema', p.variable_schema,
    'filePath', p.file_path, 'exportName', p.export_name) AS prompt,
  v.versions, v.current, v.override, m.models, m.operations, m.providers
FROM prompts p
CROSS JOIN LATERAL (
  SELECT json_agg(json_build_object('id', id, 'version', version, 'labels', labels, 'source', source, 'commitMessage', message, 'textContent', text, 'model', model, 'createdAt', iso(created_at)) ORDER BY version DESC) AS versions,
    json_agg(json_build_object('id', id, 'version', version, 'textContent', text, 'model', model, 'source', source, 'labels', labels)) FILTER (WHERE 'current' = ANY (labels)) -> 0 AS current,
    json_agg(json_build_object('id', id, 'version', version)) FILTER (WHERE 'override' = ANY (labels)) -> 0 AS override
  FROM (SELECT * FROM prompt_versions WHERE prompt_id = p.id ORDER BY version DESC LIMIT 50) last
) v
CROSS JOIN LATERAL (
  SELECT COALESCE(json_agg(DISTINCT l.model) FILTER (WHERE l.model <> ''), '[]') AS models, COALESCE(json_agg(DISTINCT l.operation) FILTER (WHERE l.operation <> ''), '[]') AS operations,
    COALESCE(json_agg(DISTINCT l.system) FILTER (WHERE l.system <> ''), '[]') AS providers
  FROM llm_calls l WHERE l.environment_id = p.environment_id AND l.prompt_slug = p.slug AND l.prompt_slug <> ''
) m
WHERE p.environment_id = :environmentId AND p.slug = :slug
