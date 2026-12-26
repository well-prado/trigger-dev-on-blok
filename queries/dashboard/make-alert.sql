-- Makes the alert that was drafted, or a group with its alerts, or says why not.
SELECT (a).status, (a).body FROM make_alert(:environmentId, :userId, CAST(:drafted AS json)) a
