-- What the form of a new alert needs to know; `goesTo` is the panel beside the alerts, unless a person comes to pick a Slack channel.
SELECT json_build_object('slack', slack_shown(CAST(:listed AS jsonb)), 'option', CASE WHEN lower(CAST(:option AS text)) = 'slack' THEN 'SLACK' END, 'emailAlertsEnabled', true, 'alertsListEnabled', COALESCE(:store = 'clickhouse', false)) AS shown,
  CASE WHEN :store = 'clickhouse' AND CAST(:option AS text) IS NULL THEN environment_path(:environmentId) || '/alerts?create=1' END AS "goesTo"
