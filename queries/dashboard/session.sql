-- A session in full; its messages are read when they are looked at. No row when the environment has none like that.
SELECT json_build_object('session', s, 'channels', session_channels(:environmentId, :session), 'transcriptRead', false, 'loadedAt', milliseconds(now())) AS page FROM session_shown(:environmentId, :session, :userId, CAST(:origin AS text)) s WHERE s IS NOT NULL
