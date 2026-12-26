-- Keeps how long a person stays signed in; no row for a time that is not one of the list.
INSERT INTO dashboard_people (user_id, session_seconds) SELECT :userId, CAST(:seconds AS integer) WHERE :seconds IN ('300', '1800', '3600', '86400', '2592000', '15778476', '31556952')
ON CONFLICT (user_id) DO UPDATE SET session_seconds = excluded.session_seconds RETURNING session_seconds AS seconds
