-- What a change to a schedule does, in the words its person approves, or why it cannot be done, with the settings it has after.
-- `asked` is what the agent said: a setting left out stays, and a null one goes away. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, CAST(:asked AS jsonb) AS said),
here AS (SELECT * FROM environments WHERE id = :environmentId),
s AS (
  SELECT f.*, CASE WHEN f.window_percent IS NOT NULL THEN f.window_percent || '%' WHEN f.window_seconds % 3600 = 0 THEN f.window_seconds / 3600 || 'h' ELSE f.window_seconds / 60 || 'm' END AS window_text,
    EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = f.id AND i.environment_id <> :environmentId) AS elsewhere
  FROM asked CROSS JOIN LATERAL find_schedule(:environmentId, CAST(:wanted AS text)) f WHERE asked.action <> 'create' AND f.id IS NOT NULL
), n AS (
  SELECT COALESCE(s.task, said ->> 'taskId') AS task, COALESCE(said ->> 'cron', s.cron) AS cron, COALESCE(said ->> 'timezone', s.timezone) AS timezone,
    CASE WHEN jsonb_exists(said, 'externalId') THEN said ->> 'externalId' ELSE s.external_id END AS external_id, CASE WHEN jsonb_exists(said, 'window') THEN said ->> 'window' ELSE s.window_text END AS window_text
  FROM asked LEFT JOIN s ON true
), t AS (
  SELECT t.trigger_source FROM worker_tasks t JOIN workers w ON w.id = t.worker_id JOIN environments e ON e.id = w.environment_id
  WHERE e.project_id = (SELECT project_id FROM here) AND t.task = (SELECT task FROM n) ORDER BY w.created_at DESC LIMIT 1
), taken AS (
  SELECT k.id, EXISTS (SELECT 1 FROM schedule_instances i WHERE i.schedule_id = k.id AND i.environment_id = :environmentId) AS here
  FROM schedules k JOIN here ON here.project_id = k.project_id CROSS JOIN asked WHERE asked.action = 'create' AND k.key = asked.said ->> 'deduplicationKey'
), changes AS (
  SELECT string_agg(format('%s: %s → %s', name, COALESCE(before, 'none'), COALESCE(after, 'none')), E'\n' ORDER BY place) AS lines
  FROM s CROSS JOIN n CROSS JOIN LATERAL (VALUES (1, 'Cron', s.cron, n.cron), (2, 'Timezone', s.timezone, n.timezone), (3, 'External ID', CAST(to_json(s.external_id) AS text), CAST(to_json(n.external_id) AS text)), (4, 'Window', s.window_text, n.window_text)) c (place, name, before, after)
  WHERE before IS DISTINCT FROM after
)
SELECT CASE
    WHEN here.archived_at IS NOT NULL THEN 'This branch is archived'
    WHEN n.window_text !~ '^((0|[1-9][0-9]{0,2}|1[0-3][0-9]{2}|14[0-3][0-9]|1440)m|(0|[1-9]|1[0-9]|2[0-4])h|(0|[1-9][0-9]?|100)%)$' THEN 'window is a duration of up to 24h, like 30m or 2h, or a share, like 50%'
    WHEN a.action = 'create' THEN CASE
      WHEN t.trigger_source IS NULL THEN format('Task %s is not in this project. Deploy it, or run the dev command, then try again', to_json(n.task))
      WHEN t.trigger_source <> 'SCHEDULED' THEN format('Task %s is not a scheduled task. Only tasks defined with schedules.task can have schedules', to_json(n.task))
      WHEN taken.here THEN format('A schedule with this deduplication key already exists: %s. Use update_schedule with that ID to change it', taken.id)
      WHEN taken.id IS NOT NULL THEN 'This deduplication key is already used by a schedule that can''t be changed from this environment. Use another key' END
    WHEN s.id IS NULL THEN 'Schedule not found. Use list_schedules to see the schedules in this environment'
    WHEN s.type = 'DECLARATIVE' THEN format('Schedule %s is declarative: it is defined in code with schedules.task and replaced on every deploy, so it can''t be changed here. Change it in the task''s code and deploy', s.id)
    WHEN s.elsewhere THEN format('Schedule %s also runs in another environment, so changing it here would change that environment too. Change it on the schedule''s page in the dashboard', s.id)
    WHEN a.action = 'update' AND changes.lines IS NULL THEN format('Schedule %s already has these settings', s.id)
    WHEN a.action = 'activate' AND s.active THEN format('Schedule %s is already active', s.id)
    WHEN a.action = 'deactivate' AND NOT s.active THEN format('Schedule %s is already inactive', s.id) END AS problem,
  concat_ws(E'\n',
    CASE a.action WHEN 'create' THEN 'Create a schedule that triggers the task on its own, again and again, until it is deactivated or deleted. It is active as soon as it is created.'
      ELSE format('%s schedule %s, which triggers task %s. It is %s now.', initcap(a.action), s.id, to_json(s.task), CASE WHEN s.active THEN 'active' ELSE 'inactive' END) END,
    CASE WHEN a.action = 'update' THEN changes.lines ELSE format(E'Cron: %s\nTimezone: %s\nWindow: %s\nExternal ID: %s', n.cron, COALESCE(n.timezone, 'UTC'), COALESCE(n.window_text, 'none'), COALESCE(CAST(to_json(n.external_id) AS text), 'none')) END,
    CASE a.action WHEN 'activate' THEN 'It starts triggering runs again at its next fire time. Fire times that passed while it was inactive are not run.'
      WHEN 'deactivate' THEN 'It triggers no runs until it is activated again, and fire times that pass meanwhile are not made up later. Runs it already triggered are not affected.'
      WHEN 'delete' THEN 'It triggers no more runs. This cannot be undone. Runs it already triggered are kept.' END,
    CASE WHEN here.type = 'DEVELOPMENT' AND a.action <> 'delete' THEN 'In a development environment it triggers runs only while the dev CLI is connected.' END) AS note,
  COALESCE(n.task, '') AS task, COALESCE(n.cron, '') AS cron, n.timezone, n.external_id AS "externalId", n.window_text AS window
FROM asked a LEFT JOIN here ON true LEFT JOIN s ON true LEFT JOIN n ON true LEFT JOIN t ON true LEFT JOIN taken ON true LEFT JOIN changes ON true
