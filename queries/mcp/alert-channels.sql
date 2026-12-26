-- The channels alerts of an environment can tell, without what signs a webhook, nor the rest of its address, which may hold a key.
SELECT COALESCE(json_agg(json_build_object('channelId', c.id, 'friendlyId', c.id, 'name', c.name, 'type', upper(c.kind), 'enabled', c.enabled, 'alertTypes', ARRAY(SELECT alert_type_name(t) FROM unnest(c.alert_types) t),
  'environmentTypes', c.environment_types, 'target', CASE c.kind WHEN 'webhook' THEN substring(c.address FROM '^[a-z]+://(?:[^/@]*@)?([^/:?#]+)') WHEN 'slack' THEN COALESCE(c.slack_channel_name, c.address) ELSE c.address END) ORDER BY c.name, c.id), '[]') AS channels
FROM usable_channels(:environmentId) c
