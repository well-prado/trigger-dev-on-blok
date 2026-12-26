-- A prompt with the version its caller gets, which is null when there is none.
SELECT p.id, p.slug, p.description, p.type, p.tags, p.model AS "defaultModel", p.config AS "defaultConfig", p.variable_schema AS "variableSchema", v.version, v.text, v.model, v.config,
  json_build_object('version', v.version, 'textContent', v.text, 'model', v.model, 'config', v.config, 'source', v.source, 'labels', v.labels, 'contentHash', v.content_hash, 'commitMessage', v.message, 'createdAt', iso(v.created_at)) AS shown,
  v.labels, COALESCE(v.model, p.model) AS "usedModel", COALESCE(v.config, p.config) AS "usedConfig"
FROM prompts p LEFT JOIN prompt_version_for(p.id, CAST(:version AS integer), CAST(:label AS text)) v ON v.id IS NOT NULL
WHERE p.environment_id = :environmentId AND p.slug = :slug
