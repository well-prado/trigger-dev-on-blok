-- What making the drafted alert or group does, in the words its person approves, or why it cannot be made. Always one row.
WITH drafted AS (SELECT CAST(:drafted AS json) AS d), asked AS (SELECT n, json_array_elements_text.value AS id FROM drafted CROSS JOIN LATERAL json_array_elements_text(d #> '{group,memberAlertIds}') WITH ORDINALITY json_array_elements_text (value, n)),
there AS (SELECT asked.n, asked.id, m.id AS known, m.shown_name, m.capability_key, m.lifecycle, m.attention, m.group_id FROM asked LEFT JOIN monitoring_alerts m ON m.id = asked.id AND m.environment_id = :environmentId),
wrong AS (
  SELECT CASE WHEN known IS NULL THEN format('Alert %s not found. Use list_alerts to see the alerts in this environment', to_json(id)) WHEN capability_key = 'alerts.group' THEN 'A group can''t contain another group'
    WHEN group_id IS NOT NULL THEN format('Alert %s (%s) is already in the group %s; dissolve that group with ungroup_alert first', to_json(shown_name), id, group_id)
    WHEN lifecycle <> 'active' THEN format('Alert %s (%s) is %s and only active alerts can be grouped; %sactivate it with activate_alert', to_json(shown_name), id, lifecycle, CASE WHEN attention = 'needs_attention' THEN 'resolve it with resolve_alert, then ' ELSE '' END) END AS problem
  FROM there ORDER BY 1 LIMIT 1
)
SELECT CASE WHEN d ->> 'refusal' IS NOT NULL THEN concat_ws(': ', d #>> '{refusal,body,error}', (SELECT concat_ws(': ', NULLIF((SELECT string_agg(p, '.') FROM json_array_elements_text(i -> 'path') p), ''), i ->> 'message') FROM (SELECT d #> '{refusal,body,issues,0}' AS i) x WHERE i IS NOT NULL))
    ELSE (SELECT problem FROM wrong) END AS problem,
  concat_ws(E'\n', CASE WHEN d ->> 'group' IS NULL THEN 'Create alert ' || draft_shown(d #> '{alerts,0}') ELSE 'Create alert group ' || draft_shown(d #> '{group,alert}') END,
    CASE WHEN d ->> 'group' IS NOT NULL THEN concat_ws(E'\n', (SELECT string_agg('New alert ' || draft_shown(a), E'\n' ORDER BY n) FROM json_array_elements(d -> 'alerts') WITH ORDINALITY x (a, n)),
      (SELECT 'These join it: ' || string_agg(format('%s (%s)', to_json(shown_name), id), ', ' ORDER BY n) FROM there), 'While the group is active its members no longer notify on their own; only the group''s notifiers are told.') END,
    'It is evaluated from now on.') AS note
FROM drafted
