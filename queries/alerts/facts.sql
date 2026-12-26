-- What an alert tells and to whom; no row when there is nothing left to send.
SELECT facts, sealed_secret AS "sealedSecret", (slack).sealed_sender AS "slackSender", (slack).organization_id AS "slackOwner", rtrim(COALESCE(NULLIF(CAST(:slack AS text), ''), 'https://slack.com'), '/') AS "slackUrl"
FROM (SELECT alert_facts(a.id) AS facts, c.sealed_secret, CASE c.kind WHEN 'slack' THEN slack_integration_for(p.organization_id, c.slack_integration_id) END AS slack
  FROM alerts a JOIN alert_channels c ON c.id = a.channel_id JOIN projects p ON p.id = c.project_id WHERE a.id = :id) told WHERE facts IS NOT NULL
