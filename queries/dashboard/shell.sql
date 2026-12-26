-- What is around a page: the person, their organizations and the environment they look at. Queues are measured, and alerts ask
-- their questions, only in ClickHouse, and what agents may do is a page only where the MCP server is on. The flags are constants
-- of ours, so they are changed as the text they are.
SELECT CAST(jsonb_set(CAST(s.root AS jsonb), '{features}', CAST(s.root AS jsonb) -> 'features' || on_here.features) AS json) AS root,
  CAST(replace(replace(CAST(s.organization AS text), '"alertsEnabled":false', '"alertsEnabled":' || on_here.measured), '"hasRemoteMcp":false', '"hasRemoteMcp":' || on_here.agents) AS json) AS organization,
  s.environment, s.moved, s."projectId", s."environmentId"
FROM dashboard_shell(:userId, :organization, :project, :environment, :origin, :timezone) s
CROSS JOIN (SELECT m.measured, m.agents, jsonb_build_object('queueMetricsEnabled', m.measured, 'queueMetricsQueryTables', m.measured, 'alertsConfigured', m.measured, 'isMcpServerEnabled', m.agents) AS features
  FROM (SELECT COALESCE(CAST(:store AS text) = 'clickhouse', false) AS measured, COALESCE(CAST(:agents AS text) = 'true', false) AS agents) m) on_here
