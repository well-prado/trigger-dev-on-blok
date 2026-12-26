-- What there is for an alert an agent wants to make, and the alert as the API takes it. A group is said by its settings and either its alerts or new ones. Always one row.
WITH asked AS (SELECT CAST(:asked AS jsonb) AS said, CAST(:group AS boolean) AS is_group)
SELECT CASE
    WHEN :store IS DISTINCT FROM 'clickhouse' THEN 'Monitoring alerts are not enabled for this project'
    WHEN NOT is_group AND (said ->> 'capabilityKey' = 'alerts.group' OR jsonb_exists(said -> 'condition', 'memberAlertIds')) THEN 'This capability cannot be created from this tool. Use create_alert_group'
    WHEN is_group AND jsonb_exists(said, 'memberAlertIds') = jsonb_exists(said, 'members') THEN 'Pass either memberAlertIds or members'
    WHEN is_group AND jsonb_array_length(COALESCE(said -> 'memberAlertIds', said -> 'members')) < 2 THEN 'A group needs at least 2 alerts'
    WHEN is_group AND said_expiry(said ->> 'expiresAt') <= now() THEN 'Pick an expiry in the future' END AS problem,
  json_build_object('id', e.project_id, 'organizationId', e.organization_id) AS project, json_build_object('id', e.id, 'type', e.type) AS environment, ARRAY(SELECT c.id FROM usable_channels(e.id) c) AS channels,
  -- The environment is found already; its name is only there for the shape.
  CASE WHEN is_group THEN jsonb_build_object('capabilityKey', 'alerts.group', 'environment', 'prod', 'name', trim(said ->> 'name'), 'params', CAST('{}' AS jsonb), 'notifiers', said -> 'notifiers',
      'behavior', CASE WHEN jsonb_exists(said, 'expiresAt') THEN jsonb_build_object('expiresAt', said -> 'expiresAt') ELSE '{}' END,
      'condition', jsonb_build_object('kind', 'state', 'stateKey', 'group', 'compositeMode', COALESCE(said ->> 'compositeMode', 'any')) || CASE WHEN jsonb_exists(said, 'memberAlertIds') THEN jsonb_build_object('memberAlertIds', said -> 'memberAlertIds') ELSE '{}' END)
      || CASE WHEN jsonb_exists(said, 'members') THEN jsonb_build_object('members', (SELECT jsonb_agg('{"behavior": {}, "params": {}}' || m ORDER BY n) FROM jsonb_array_elements(said -> 'members') WITH ORDINALITY x (m, n))) ELSE '{}' END
    ELSE '{"behavior": {}, "params": {}}' || said || '{"environment": "prod"}' END AS body
FROM asked JOIN environments e ON e.id = :environmentId
