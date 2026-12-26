-- Ends the access of an agent, when it is of the client that says so.
SELECT end_personal_token(t.id) FROM personal_tokens t JOIN oauth_clients c ON c.id = t.oauth_client_id
WHERE t.id = :tokenId AND (CAST(:clientId AS text) IS NULL OR c.client_id = :clientId)
