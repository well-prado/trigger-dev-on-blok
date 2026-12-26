-- The last 50 versions of a prompt; no row when there is no such prompt.
SELECT COALESCE((SELECT json_agg(json_build_object('id', v.id, 'version', v.version, 'labels', v.labels, 'source', v.source, 'model', v.model, 'textContent', v.text, 'commitMessage', v.message,
  'contentHash', v.content_hash, 'createdAt', iso(v.created_at)) ORDER BY v.version DESC) FROM (SELECT * FROM prompt_versions WHERE prompt_id = p.id ORDER BY version DESC LIMIT 50) v), '[]') AS versions
FROM prompts p WHERE p.environment_id = :environmentId AND p.slug = :slug
