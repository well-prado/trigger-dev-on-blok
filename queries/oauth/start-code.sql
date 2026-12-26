-- Keeps what an agent asks of a person, until they answer, and says at what page: to sign in first, when nobody has. A null path: something is wrong with it.
WITH made AS (
  INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, challenge, scopes, resource)
  SELECT :codeHash, c.id, CAST(:userId AS text), CAST(:redirectUri AS text), CAST(:challenge AS text), ARRAY(SELECT json_array_elements_text(CAST(:scopes AS json))), :resource
  FROM oauth_clients c WHERE c.client_id = :clientId AND CAST(:error AS text) IS NULL AND CAST(:userId AS text) IS NOT NULL
  RETURNING code_hash
)
SELECT CASE WHEN CAST(:userId AS text) IS NULL THEN '/login?redirectTo=' || url_encoded('/oauth/authorize?' || (SELECT string_agg(url_encoded(key) || '=' || url_encoded(value), '&') FROM json_each_text(CAST(:asked AS json))))
  ELSE (SELECT '/account/authorization-code/' || :code || COALESCE('?state=' || url_encoded(CAST(:state AS text)), '') FROM made) END AS path
