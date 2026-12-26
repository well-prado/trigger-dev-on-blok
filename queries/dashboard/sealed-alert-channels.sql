-- The sealed secrets of the webhooks that tell of this kind of environment.
SELECT c.id, c.sealed_secret AS secret FROM alert_channels c JOIN environments e ON e.id = :environmentId AND c.project_id = e.project_id AND e.type = ANY (c.environment_types) WHERE c.kind = 'webhook' ORDER BY c.id
