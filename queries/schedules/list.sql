-- One page of the schedules of an environment, newest first.
WITH mine AS (
  SELECT s FROM schedules s JOIN schedule_instances i ON i.schedule_id = s.id WHERE i.environment_id = :environmentId
)
SELECT CAST(COALESCE((SELECT json_agg(schedule_facts(p.s, :environmentId)) FROM (
    SELECT s FROM mine ORDER BY (s).created_at DESC, (s).id LIMIT LEAST(CAST(:size AS integer), 100) OFFSET (CAST(:page AS integer) - 1) * LEAST(CAST(:size AS integer), 100)
  ) p), '[]') AS text) AS schedules,
  CAST(count(*) AS integer) AS count, CAST(CEIL(count(*) / CAST(LEAST(CAST(:size AS integer), 100) AS numeric)) AS integer) AS pages
FROM mine
