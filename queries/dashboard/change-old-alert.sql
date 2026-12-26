-- Hands what a channel tells by itself to alerts, or stops it.
SELECT (a).status, (a).body FROM change_old_alert(:environmentId, :userId, CAST(:said AS json)) a
