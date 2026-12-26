-- Changes the tags or the metadata of a session.
SELECT (a).* FROM change_session(:environmentId, :session, CAST(:change AS json)) a
