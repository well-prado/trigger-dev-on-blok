-- The tags of an environment's waitpoint tokens that start with what was typed.
WITH found AS (
  SELECT DISTINCT t.tag FROM waitpoints w, unnest(w.tags) t (tag) WHERE w.environment_id = :environmentId AND w.type = 'MANUAL' AND starts_with(lower(t.tag), lower(COALESCE(:typed, ''))) ORDER BY t.tag LIMIT 26
)
SELECT COALESCE((SELECT json_agg(json_build_object('name', tag) ORDER BY tag) FROM (SELECT tag FROM found ORDER BY tag LIMIT 25) p), '[]') AS tags, (SELECT count(*) FROM found) > 25 AS "hasMore", COALESCE(trim(:typed), '') <> '' AS "hasFilters"
