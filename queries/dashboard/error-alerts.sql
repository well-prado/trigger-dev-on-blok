-- Who is told of new errors in this kind of environment. `listed` is what Slack answered.
SELECT CAST(shown AS jsonb) || jsonb_build_object('alertData', CAST(shown -> 'alertData' AS jsonb) || jsonb_build_object('slack', slack_shown(CAST(:listed AS jsonb)))) AS shown FROM error_alerts(:environmentId) shown
