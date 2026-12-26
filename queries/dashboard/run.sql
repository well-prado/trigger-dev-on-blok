-- A run of the environment with the whole trace it is in, for its page.
SELECT json_build_object('id', substr(r.id, 5), 'number', 0, 'friendlyId', r.id, 'taskIdentifier', r.task, 'traceId', r.trace_id, 'spanId', r.span_id, 'status', run_status(r), 'isFinished', r.finished_at IS NOT NULL,
    'createdAt', iso(r.created_at), 'startedAt', iso(r.started_at), 'completedAt', iso(r.finished_at), 'finishedAt', iso(r.finished_at), 'logsDeletedAt', NULL,
    'rootTaskRun', (SELECT json_build_object('friendlyId', t.id, 'spanId', t.span_id) FROM runs t WHERE t.id = r.root_id), 'parentTaskRun', (SELECT json_build_object('friendlyId', t.id, 'spanId', t.span_id) FROM runs t WHERE t.id = r.parent_id),
    'session', (SELECT joined_members(json_build_object('session', json_build_object('friendlyId', s.id, 'externalId', s.external_id)), run_handovers(r)) FROM session_runs x JOIN sessions s ON s.id = x.session_id WHERE x.run_id = r.id),
    'environment', CAST(environment_person(e) AS jsonb) || jsonb_build_object('organizationId', e.organization_id, 'userId', (SELECT user_id FROM organization_members WHERE id = e.member_id))) AS run,
  COALESCE(:store = 'clickhouse', false) AS "alertsEnabled",
  runs_around(e.id, :tableState, r.id) AS "runsList",
  EXISTS (SELECT FROM session_runs x WHERE x.run_id = r.id) AS "isAgentRun",
  (SELECT count(*) FROM (SELECT FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id LIMIT 10001) l) > 10000 AS "isTruncated",
  (SELECT CAST(json_agg(span_message(t) ORDER BY (t).started_ns, (t).kind = 'UNSPECIFIED', (t).run_id) AS text)
    FROM (SELECT s FROM trace_spans s WHERE s.environment_id = r.environment_id AND s.trace_id = r.trace_id ORDER BY s.started_ns LIMIT 10000) l (t)) AS spans
FROM runs r JOIN environments e ON e.id = r.environment_id WHERE r.id = :id AND r.environment_id = :environmentId
