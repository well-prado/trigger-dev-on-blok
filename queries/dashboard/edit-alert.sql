-- What a person does to an alert on its page, or why it cannot be done, and where they go then unless they stay to read the answer.
SELECT c.status, c.problem, CASE WHEN CAST(:said AS json) ->> 'respond' IS NULL THEN environment_path(:environmentId) || '/alerts' || CASE WHEN CAST(:said AS json) ->> 'intent' IN ('delete', 'ungroup') THEN '' ELSE '/' || :alert END END AS leads
FROM change_monitoring_alert(:environmentId, :userId, :alert, CAST(:said AS json)) c
