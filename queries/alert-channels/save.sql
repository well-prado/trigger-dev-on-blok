-- Makes a channel or changes it, and gives its id and its sealed secret, which may be of one that was there. No row when it names
-- a Slack connection the project's organization does not have.
SELECT c.id, c.sealed_secret AS "sealedSecret" FROM (SELECT (save_alert_channel(p.id, asked.said)).* FROM projects p CROSS JOIN (SELECT CAST(:said AS json) AS said) asked
  WHERE p.id = :projectId AND (asked.said ->> 'integrationId' IS NULL OR EXISTS (SELECT 1 FROM slack_integrations i WHERE i.id = asked.said ->> 'integrationId' AND i.organization_id = p.organization_id AND i.deleted_at IS NULL)) OFFSET 0) c
