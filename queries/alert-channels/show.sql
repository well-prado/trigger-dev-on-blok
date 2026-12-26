-- A channel as the API tells it, with its secret opened by the caller.
SELECT present_members(json_build_object('id', id, 'name', name, 'alertTypes', alert_types, 'channel', kind,
  'channelData', CASE kind WHEN 'email' THEN json_build_object('email', address) ELSE json_build_object('url', address, 'secret', CAST(:secret AS text)) END, 'deduplicationKey', own_key)) AS channel
FROM alert_channels WHERE id = :id
