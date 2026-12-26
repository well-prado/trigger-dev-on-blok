-- One page of the schedules of an environment, newest first, with what an agent looks for.
WITH asked AS (
  SELECT asked_list(a, 'tasks') AS tasks, upper(a ->> 'type') AS type, lower(COALESCE(a ->> 'search', '')) AS typed FROM (SELECT CAST(:asked AS jsonb) AS a) a
), mine AS (
  SELECT s FROM asked q, schedules s JOIN schedule_instances i ON i.schedule_id = s.id
  WHERE i.environment_id = :environmentId AND (q.tasks IS NULL OR s.task = ANY (q.tasks)) AND (q.type IS NULL OR s.type = q.type)
    AND strpos(lower(concat_ws(' ', s.id, s.external_id, CASE WHEN s.own_key THEN s.key END, s.cron)), q.typed) > 0
)
SELECT CAST(COALESCE((SELECT json_agg(schedule_facts(p.s, :environmentId)) FROM (SELECT s FROM mine ORDER BY (s).created_at DESC, (s).id LIMIT :size OFFSET (CAST(:page AS integer) - 1) * CAST(:size AS integer)) p), '[]') AS text) AS schedules,
  CAST(count(*) AS integer) AS count, CAST(ceil(count(*) / CAST(:size AS numeric)) AS integer) AS pages FROM mine
