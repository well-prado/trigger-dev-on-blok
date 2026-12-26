-- What a change to an alert does, in the words its person approves, or why it cannot be done, with the change as `change_monitoring_alert` takes it.
-- `asked` has only what the agent said. Always one row.
WITH asked AS (
  SELECT CAST(:action AS text) AS action, said, said_expiry(said ->> 'expiresAt') AS ends, trim(said ->> 'name') AS name, said ->> 'compositeMode' AS mode,
    (SELECT string_agg('channel:' || (n ->> 'channelId'), ',' ORDER BY place) FROM jsonb_array_elements(said -> 'notifiers') WITH ORDINALITY x (n, place)) AS channels
  FROM (SELECT CAST(:asked AS jsonb) AS said) x
), a AS (
  SELECT m.*, m.capability_key = 'alerts.group' AS is_group, COALESCE(m.condition ->> 'compositeMode', 'any') AS mode, format('%s (%s)', to_json(m.shown_name), m.id) AS shown,
    CASE WHEN m.attention = 'needs_attention' THEN 'needs_attention' WHEN m.lifecycle = 'active' THEN 'active' ELSE 'inactive' END AS state
  FROM monitoring_alerts m WHERE m.id = :alertId AND m.environment_id = :environmentId
), told AS (
  SELECT c.* FROM a CROSS JOIN asked CROSS JOIN LATERAL chosen_channels(:environmentId, COALESCE(asked.channels, (SELECT string_agg('channel:' || (n ->> 'channelId'), ',') FROM json_array_elements(a.notifiers) n), '')) c
), g AS (
  SELECT p.id, format('%s (%s)', to_json(p.shown_name), p.id) AS shown, (SELECT count(*) FROM monitoring_alerts m WHERE m.group_id = p.id) AS size,
    (SELECT string_agg(format('%s (%s)', to_json(m.shown_name), m.id), ', ') FROM monitoring_alerts m WHERE m.group_id = p.id AND m.id <> a.id) AS others
  FROM a JOIN monitoring_alerts p ON p.id = a.group_id
), members AS (
  SELECT COALESCE(string_agg(format('%s (%s), %s', to_json(m.shown_name), m.id, m.lifecycle), '; ' ORDER BY m.created_at, m.id), 'it has none') AS shown FROM a JOIN monitoring_alerts m ON m.group_id = a.id
), back AS (
  -- Those that come back to a group that goes on.
  SELECT count(*) FILTER (WHERE fits) AS size, count(*) AS asked, string_agg(CASE WHEN fits THEN format('%s (%s) rejoins the group', to_json(shown_name), id) ELSE format('%s is not active or is in another group: dropped', id) END, '; ' ORDER BY place) AS shown
  FROM (SELECT i.id, i.place, m.shown_name, COALESCE(m.capability_key <> 'alerts.group' AND m.environment_id = a.environment_id AND (m.group_id = a.id OR (m.group_id IS NULL AND m.lifecycle = 'active')), false) AS fits
    FROM a CROSS JOIN LATERAL jsonb_array_elements_text(a.condition -> 'memberAlertIds') WITH ORDINALITY i (id, place) LEFT JOIN monitoring_alerts m ON m.id = i.id WHERE a.is_group) one
), changes AS (
  SELECT string_agg(format('%s: %s → %s', what, before, after), E'\n' ORDER BY place) AS lines FROM a CROSS JOIN asked CROSS JOIN told CROSS JOIN LATERAL (VALUES
    (1, 'Composite mode', a.mode, asked.mode), (2, 'Name', CAST(to_json(a.name) AS text), CAST(to_json(asked.name) AS text)),
    (3, 'Expiry', expiry_shown(a.expires_at), CASE WHEN asked.ends IS NOT NULL THEN expiry_shown(asked.ends) END),
    (4, 'Notifiers', notifiers_shown(a.notifiers), CASE WHEN asked.channels IS NOT NULL THEN notifiers_shown(told.notifiers) END)) c (place, what, before, after)
  WHERE after IS NOT NULL AND before IS DISTINCT FROM after
)
SELECT CASE
    WHEN :store IS DISTINCT FROM 'clickhouse' THEN 'Monitoring alerts are not enabled for this project'
    WHEN a.id IS NULL THEN 'Alert not found. Use list_alerts to see the alerts in this environment'
    WHEN asked.mode IS NOT NULL AND NOT a.is_group THEN 'compositeMode only applies to alert groups'
    WHEN char_length(asked.name) NOT BETWEEN 1 AND 120 THEN 'name has 1 to 120 characters'
    WHEN asked.said ->> 'expiresAt' IS NOT NULL AND COALESCE(asked.ends, '-infinity') <= now() THEN 'Pick an expiry in the future'
    WHEN (asked.channels IS NOT NULL OR asked.action = 'activate') AND told.problem IS NOT NULL THEN 'One or more notifier channels are not available in this environment; list_alert_channels shows the channels you can pass as notifiers'
    WHEN asked.action = 'ungroup' AND NOT a.is_group THEN 'This alert is not a group'
    WHEN asked.action = 'resolve' AND a.state <> 'needs_attention' THEN 'Only an alert that needs attention can be resolved, and this one does not'
    WHEN asked.action IN ('stop', 'activate', 'delete') AND a.state = 'needs_attention' THEN format('Alert %s needs attention and is %s; resolve it with resolve_alert first', a.shown, a.lifecycle)
    WHEN asked.action = 'stop' AND a.state <> 'active' THEN format('Alert %s is already %s, so there is nothing to stop', a.shown, a.lifecycle)
    WHEN asked.action = 'activate' AND a.state <> 'inactive' THEN format('Alert %s is already active', a.shown)
    WHEN asked.action = 'activate' AND COALESCE(asked.ends, a.expires_at) <= now() THEN 'The alert''s expiry has passed. Pass a new expiresAt, or "none"'
    WHEN asked.action = 'activate' AND a.is_group AND back.size < 2 THEN format('Only %s of %s alerts can be regrouped; ungroup and create the group again', back.size, back.asked)
    WHEN asked.action = 'delete' AND a.state <> 'inactive' THEN format('Alert %s is active; stop it with stop_alert first, then delete it', a.shown)
    WHEN asked.action = 'update' AND changes.lines IS NULL THEN format('Alert %s already has these settings', a.shown) END AS problem,
  concat_ws(E'\n', format('%s alert %s.', initcap(asked.action), a.shown),
    CASE WHEN asked.action = 'update' THEN changes.lines END,
    CASE asked.action WHEN 'resolve' THEN 'It no longer needs attention, and raises again when its condition is met again.'
      WHEN 'stop' THEN 'It is no longer evaluated and sends no more notifications until it is activated.'
      WHEN 'activate' THEN concat_ws(E'\n', 'It is evaluated again from now on, and what came before does not raise it.', 'Expiry: ' || expiry_shown(COALESCE(asked.ends, a.expires_at)), 'Notifiers: ' || notifiers_shown(told.notifiers), 'Condition: ' || CAST(a.condition AS text), 'Query: ' || to_json(a.query))
      WHEN 'delete' THEN 'It is deleted with all of its activity and the record of its notifications. This cannot be undone.'
      WHEN 'ungroup' THEN 'The group is deleted with all of its activity and the record of its notifications. This cannot be undone.' END,
    CASE WHEN a.is_group AND asked.action IN ('stop', 'delete', 'ungroup') THEN 'Every member leaves the group and goes on as it is: ' || members.shown END,
    CASE WHEN a.is_group AND asked.action = 'activate' THEN 'Members: ' || back.shown END,
    CASE WHEN asked.action = 'stop' THEN 'It stays in the group ' || g.shown || ', which takes no account of it while it is stopped.'
      WHEN asked.action = 'delete' THEN CASE WHEN g.size < 3 THEN format('It leaves the group %s, which then has fewer than 2 members and is deleted too; %s goes on alone.', g.shown, g.others) ELSE format('It leaves the group %s.', g.shown) END END) AS note,
  a.id, a.shown,
  json_build_object('intent', CASE asked.action WHEN 'update' THEN 'edit' ELSE asked.action END, 'name', asked.name, 'expiresAt', asked.said ->> 'expiresAt', 'notifierIds', asked.channels, 'compositeMode', asked.mode) AS change
FROM asked CROSS JOIN members CROSS JOIN back CROSS JOIN changes LEFT JOIN a ON true LEFT JOIN told ON true LEFT JOIN g ON true
