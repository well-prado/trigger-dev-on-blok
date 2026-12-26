-- Changes what agents may do in an organization. The page shows whatever `error` holds, so it is there only when something went wrong.
SELECT state = 'INVALID' AS invalid, CASE state
  WHEN 'DONE' THEN json_build_object('ok', true, 'toast', json_build_object('type', 'success', 'message', note))
  WHEN 'LEADS' THEN json_build_object('ok', false, 'redirectTo', note)
  ELSE json_build_object('ok', false, 'error', note, 'toast', json_build_object('type', 'error', 'message', note)) END AS answer
FROM change_access(:organizationId, :userId, CAST(:token AS text), CAST(:said AS jsonb), CAST(:tools AS jsonb))
WHERE CAST(:enabled AS text) = 'true'
UNION ALL SELECT false, json_build_object('ok', false, 'redirectTo', CAST(:home AS text)) WHERE CAST(:enabled AS text) IS DISTINCT FROM 'true'
