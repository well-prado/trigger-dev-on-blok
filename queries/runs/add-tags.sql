-- Adds the tags a run does not have yet, up to 10 in all; `added` is null when they would not fit.
WITH target AS (
  SELECT id, tags, ARRAY(SELECT DISTINCT t FROM jsonb_array_elements_text(CASE jsonb_typeof(CAST(:tags AS jsonb)) WHEN 'array' THEN CAST(:tags AS jsonb) ELSE jsonb_build_array(CAST(:tags AS jsonb)) END) t WHERE t <> ALL (tags) AND btrim(t) <> '') AS fresh
  FROM runs WHERE id = :id AND environment_id = :environmentId
  FOR UPDATE
), moved AS (
  UPDATE runs r SET tags = r.tags || t.fresh, updated_at = now()
  FROM target t WHERE r.id = t.id AND cardinality(t.fresh) > 0 AND cardinality(t.tags || t.fresh) <= 10
)
SELECT cardinality(fresh) AS added, cardinality(tags || fresh) AS total,
  CASE WHEN cardinality(fresh) = 0 THEN 'No new tags to add' ELSE 'Successfully set ' || cardinality(fresh) || ' new tags.' END AS message
FROM target
