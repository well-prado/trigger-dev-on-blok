-- Keeps a connected workspace.
INSERT INTO slack_integrations (organization_id, team_id, team_name, sealed_sender, sealed_reader) VALUES (:organizationId, CAST(:teamId AS text), CAST(:teamName AS text), :sender, :reader) RETURNING id
