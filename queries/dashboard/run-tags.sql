-- The tags the runs of a time had, those that hold what was typed.
WITH size AS (
  SELECT CASE WHEN CAST(:asked AS jsonb) ->> 'limit' ~ '^\d{1,2}$|^100$' THEN CAST(CAST(:asked AS jsonb) ->> 'limit' AS integer) ELSE 25 END AS most
), found AS (
  SELECT DISTINCT t.tag FROM asked_since(CAST(:asked AS jsonb)) s, runs r, unnest(r.tags) t (tag)
  WHERE r.environment_id = :environmentId AND r.created_at BETWEEN s.since AND s.until AND strpos(lower(t.tag), lower(COALESCE(CAST(:asked AS jsonb) ->> 'name', ''))) > 0
  ORDER BY t.tag LIMIT (SELECT most + 1 FROM size)
)
SELECT COALESCE((SELECT json_agg(tag ORDER BY tag) FROM (SELECT tag FROM found ORDER BY tag LIMIT (SELECT most FROM size)) p), '[]') AS tags, (SELECT count(*) FROM found) > (SELECT most FROM size) AS "hasMore",
  COALESCE(trim(CAST(:asked AS jsonb) ->> 'name'), '') <> '' AS "hasFilters"
