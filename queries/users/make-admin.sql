-- Lets a person run this server. No row when nobody has the address.
INSERT INTO admins (user_id) SELECT id FROM blok_auth_users WHERE email = lower(:email) ON CONFLICT (user_id) DO UPDATE SET user_id = excluded.user_id RETURNING user_id AS id
