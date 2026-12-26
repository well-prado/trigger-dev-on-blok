-- What to say to who opens the link of an invite. The invite itself is answered on the page of invites.
SELECT json_build_object('message', CASE WHEN COALESCE(CAST(:token AS text), '') = '' THEN 'Invalid invite URL. Please ask the person who invited you to send another invite.'
    WHEN u.id IS NULL THEN 'Please log in to accept the invite.'
    WHEN i.id IS NULL THEN 'Invite not found. Please ask the person who invited you to send another invite.'
    WHEN lower(i.email) <> lower(u.email) THEN format('This invite is for %s, but you are logged in as %s.', i.email, u.email)
    ELSE 'Invite retrieved' END,
  'type', CASE WHEN COALESCE(CAST(:token AS text), '') <> '' AND (u.id IS NULL OR lower(i.email) = lower(u.email)) THEN 'success' ELSE 'error' END, 'options', json_build_object('ephemeral', false)) AS toast,
  CASE WHEN u.id IS NULL THEN '/login' ELSE home_of(u.id) END AS "goesTo"
FROM (VALUES (1)) one (n)
LEFT JOIN blok_auth_users u ON u.id = :userId
LEFT JOIN organization_invites i ON i.token = :token
