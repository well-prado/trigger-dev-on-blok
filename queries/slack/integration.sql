-- The workspace an organization has connected; without one, whether it may connect one here.
SELECT i.id, i.sealed_reader AS reader, rtrim(COALESCE(NULLIF(CAST(:address AS text), ''), 'https://slack.com'), '/') AS url,
  CASE WHEN i.id IS NOT NULL THEN 'CONNECTED' WHEN CAST(:clientId AS text) <> '' THEN 'NOT_CONFIGURED' ELSE 'NOT_AVAILABLE' END AS status
FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT * FROM slack_integrations WHERE organization_id = :organizationId AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1) i ON true
