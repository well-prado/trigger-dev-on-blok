-- Makes an action over the runs chosen by hand, or over all the filters of the page find. Says why when it may not.
SELECT s.id, CASE WHEN s.id IS NULL THEN json_build_object('type', 'error', 'message', COALESCE(u.unread, 'Failed to create bulk action: ' || s.message)) ELSE json_build_object('type', 'success', 'message', 'Bulk action started') END AS toast,
  COALESCE(environment_path(:environmentId) || '/bulk-actions/' || s.id, :back) AS "goesTo"
FROM (SELECT CAST(:form AS jsonb) AS form, CAST(:asked AS jsonb) AS asked) a CROSS JOIN LATERAL (SELECT CASE WHEN form ->> 'mode' = 'filter' THEN unread_filter(asked) WHEN asked_list(form, 'selectedRunIds') IS NULL THEN 'Select at least one run' END AS unread) u
LEFT JOIN LATERAL start_bulk_action(:environmentId, form ->> 'action', form ->> 'title', NULLIF(form ->> 'region', '__no_override__'),
  jsonb_build_object('asked', CASE form ->> 'mode' WHEN 'selected' THEN jsonb_build_object('runId', asked_list(form, 'selectedRunIds')) ELSE frozen_filters(asked) END), :userId,
  jsonb_build_object('version', form ->> 'version', 'into', form ->> 'replayEnvironment', 'notifies', COALESCE(form ->> 'emailNotification' = 'on', false))) s ON u.unread IS NULL
