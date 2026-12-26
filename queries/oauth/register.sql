-- Registers an application, once for the same registration, and says what it is answered.
INSERT INTO oauth_clients (client_id, is_document, name, shown_name, redirect_uris, registration_hash, family)
VALUES (replace(CAST(gen_random_uuid() AS text), '-', ''), false, CAST(:name AS text), CAST(:shownName AS text), ARRAY(SELECT json_array_elements_text(CAST(:redirectUris AS json))), :registrationHash, :family)
ON CONFLICT (registration_hash) DO UPDATE SET used_at = now()
RETURNING client_id AS "clientId", CAST(extract(epoch FROM created_at) AS integer) AS "issuedAt"
