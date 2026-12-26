-- Where an application may be answered, null when it is not known, and the address to read what it says of itself at, when that is not known or is an hour old and
-- somebody signed in asks.
SELECT CASE WHEN c.read_until IS NULL OR c.read_until > now() THEN array_to_json(c.redirect_uris) END AS "redirectUris",
  CASE WHEN CAST(:userId AS text) IS NOT NULL AND asked.id ~ '^https://([a-z0-9-]+\.)+[a-z]{2,}(:[0-9]+)?/[^#[:space:]]+$' AND asked.id !~ '^https://[^/]*\.localhost[:/]' AND (c.read_until IS NULL OR c.read_until <= now()) THEN asked.id END AS "documentUrl"
FROM (SELECT COALESCE(CAST(:clientId AS text), '') AS id) asked LEFT JOIN oauth_clients c ON c.client_id = asked.id
