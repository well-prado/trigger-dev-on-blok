-- One page of an environment's queues to choose from, by name.
WITH q AS (
  SELECT GREATEST(COALESCE(CAST(:page AS integer), 1), 1) AS page, LEAST(COALESCE(CAST(:size AS integer), 20), 100) AS size
), found AS (
  SELECT u.*, row_number() OVER (ORDER BY regexp_replace(u.name, '^task/', '')) AS place FROM queues u
  WHERE u.environment_id = :environmentId AND u.name NOT LIKE 'limit/%' AND strpos(lower(u.name), lower(COALESCE(:typed, ''))) > 0
    AND (COALESCE(:type, '') = '' OR :type = CASE WHEN u.name LIKE 'task/%' THEN 'task' ELSE 'custom' END) AND NOT EXISTS (SELECT 1 FROM dashboard_queues d WHERE d.queue_id = u.id AND d.archived_at IS NOT NULL)
)
SELECT COALESCE((SELECT json_agg(CAST(queue_shown(f.name) AS jsonb) || jsonb_build_object('id', f.id, 'paused', f.paused) ORDER BY f.place) FROM found f WHERE f.place > (q.page - 1) * q.size AND f.place <= q.page * q.size), '[]') AS queues,
  q.page AS "currentPage", (SELECT count(*) FROM found) > q.page * q.size AS "hasMore", COALESCE(:typed, '') <> '' OR COALESCE(:type, '') <> '' AS "hasFilters" FROM q
