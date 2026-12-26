-- Keeps what an application says of itself at its address, for an hour.
INSERT INTO oauth_clients (client_id, is_document, name, shown_name, redirect_uris, family, read_until)
VALUES (:clientId, true, CAST(:name AS text), CAST(:shownName AS text), ARRAY(SELECT json_array_elements_text(CAST(:redirectUris AS json))), :clientId, now() + interval '1 hour')
ON CONFLICT (client_id) DO UPDATE SET name = excluded.name, shown_name = excluded.shown_name, redirect_uris = excluded.redirect_uris, read_until = excluded.read_until, used_at = now()
