-- Ends a visit to Slack, once, for the person and the browser that began it, while they are in the organization.
DELETE FROM slack_visits v USING organization_members m
WHERE v.state_hash = encode(sha256(convert_to(:state, 'UTF8')), 'hex') AND v.browser_hash = encode(sha256(convert_to(CAST(:browser AS text), 'UTF8')), 'hex')
  AND v.user_id = :userId AND v.expires_at > now() AND m.organization_id = v.organization_id AND m.user_id = v.user_id
RETURNING v.organization_id AS "organizationId", v.return_to AS "returnTo"
