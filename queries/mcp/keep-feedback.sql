-- Keeps what an agent says of the server.
INSERT INTO mcp_feedback (user_id, project_id, type, tool, message)
SELECT :userId, (SELECT p.id FROM projects p JOIN organization_members m ON m.organization_id = p.organization_id AND m.user_id = :userId WHERE p.external_ref = CAST(:projectRef AS text) AND p.deleted_at IS NULL), COALESCE(CAST(:type AS text), 'other'), :tool, :message WHERE char_length(:message) BETWEEN 1 AND 4000
