-- The sealed secrets of the webhooks of a project.
SELECT c.id, c.sealed_secret AS secret FROM alert_channels c WHERE c.project_id = :projectId AND c.kind = 'webhook' ORDER BY c.id
