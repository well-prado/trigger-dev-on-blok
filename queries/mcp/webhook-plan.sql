-- What a change to a webhook endpoint does, in the words its person approves, or why it cannot be done. Always one row.
WITH asked AS (SELECT CAST(:action AS text) AS action, COALESCE(CAST(:keptSeconds AS integer), 0) AS kept), e AS (SELECT (find_webhook(:environmentId, :endpoint)).*),
s AS (SELECT e.id, format('webhook endpoint %s (%s)', to_json(e.declared_id), e.id) AS shown, e.verifier #>> '{config,scheme}' = 'asymmetric' AS by_key FROM e)
SELECT CASE
    WHEN e.id IS NULL THEN 'Webhook endpoint not found. Use list_webhook_endpoints to see the endpoints in this environment'
    WHEN a.action = 'clear-secret' AND e.secret_sealed IS NULL THEN format('Endpoint %s has no signing secret', e.id)
    WHEN a.action = 'generate-verify-token' AND e.verifier -> 'getHandshake' IS NULL THEN 'This endpoint''s source does not verify its URL with a GET request'
    WHEN a.action = 'disable-endpoint' AND e.turned_off_at IS NOT NULL THEN format('Endpoint %s is already paused', e.id)
    WHEN a.action = 'enable-endpoint' AND e.turned_off_at IS NULL AND e.is_declared THEN format('Endpoint %s is not paused', e.id)
    WHEN a.action = 'generate-secret' AND s.by_key THEN 'Cannot generate a secret for an asymmetric endpoint; set its public key instead' END AS problem,
  concat_ws(E'\n', format(CASE a.action WHEN 'clear-secret' THEN 'Remove the signing secret from %s.' WHEN 'generate-verify-token' THEN 'Generate a new verification token for %s and show it once in the result.' WHEN 'disable-endpoint' THEN 'Pause %s.'
      WHEN 'enable-endpoint' THEN 'Resume %s.' WHEN 'generate-secret' THEN 'Generate a new random signing secret on the server for %s and show it once in the result.'
      ELSE CASE WHEN s.by_key THEN 'Set the public key of %s. Check it matches the one your provider shows.' ELSE 'Set the signing secret of %s. Check it matches the one your provider shows for this endpoint.' END END, s.shown),
    CASE a.action
      WHEN 'clear-secret' THEN E'The stored secret is deleted, with a replaced one that is still accepted, and cannot be recovered.\nUntil a new secret is set, every delivery to the endpoint is rejected and not recorded, so its subscribers get no runs.\nIts verification token is not changed.'
      WHEN 'generate-verify-token' THEN E'It replaces the current token: the provider''s URL verification succeeds only with the new one from now on.\nSigning secrets and deliveries are not changed.'
      WHEN 'disable-endpoint' THEN E'Requests to its URL are answered 404 and not recorded, so events the provider sends while it is paused are lost unless it sends them again later.\nRuns already waiting on it are not resumed by new events. Deliveries already accepted still run, and replays still work.\nA deploy does not resume it.'
      WHEN 'enable-endpoint' THEN E'Its URL accepts deliveries again and they trigger its subscribers.\nEvents sent while it was paused are not recovered.'
      ELSE CASE WHEN a.kept > 0 THEN format('The current secret, if any, keeps verifying deliveries for %s seconds and any older one stops now.', a.kept) ELSE 'Any other secret stops verifying deliveries immediately.' END END,
    CASE WHEN a.action = 'enable-endpoint' AND NOT e.is_declared THEN 'The current version does not declare it: deliveries go to the subscribers of the version that last did, and the next deploy that leaves it out makes it inactive again.' END) AS note,
  e.id, e.declared_id AS "declaredId"
FROM asked a LEFT JOIN e ON true LEFT JOIN s ON true
