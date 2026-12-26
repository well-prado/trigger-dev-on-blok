-- Trades a code, or what renews an access, for the next one: how to sign it, or why not.
SELECT a.error, COALESCE(a.description, '') AS description, a.token_id AS "tokenId", a.client_id AS "clientId", array_to_json(a.scopes) AS scopes, array_to_string(a.scopes, ' ') AS scope, a.seconds
FROM oauth_token(CAST(:said AS json), 'pat_' || replace(CAST(gen_random_uuid() AS text), '-', ''), :tokenHash, :refreshHash) a
