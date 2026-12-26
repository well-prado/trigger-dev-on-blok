-- What the form of a new channel needs to know.
SELECT json_build_object('slack', slack_shown(CAST(:slack AS jsonb)), 'emailAlertsEnabled', true) AS shown
