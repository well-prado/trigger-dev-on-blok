-- What the page of a CLI login says once it was approved: the code to type, or the CLI's own page on this machine. An agent waits at `path`:
-- the page's code is told of it, as a request of its own could not follow it there, and a form is sent on.
SELECT CASE WHEN COALESCE(:accept, '') NOT LIKE '%application/json%' THEN CAST(:path AS text) END AS location,
  CASE WHEN CAST(:path AS text) IS NOT NULL THEN jsonb_build_object('redirectTo', CAST(:path AS text)) ELSE jsonb_build_object('source', COALESCE(CAST(:asked AS json) ->> 'source', 'cli'), 'clientName', COALESCE(CAST(:asked AS json) ->> 'clientName', 'unknown')) || CASE
    WHEN CAST(:isAgent AS boolean) THEN jsonb_build_object('success', false, 'oauth', true, 'impersonating', false, 'error', 'This authorization request is invalid or has expired.')
    WHEN json_array_length(CAST(:approved AS json)) = 0 THEN jsonb_build_object('success', false, 'oauth', false, 'error', 'Invalid authorization code, code already used, or code expired')
    ELSE jsonb_build_object('success', true, 'approvalCode', CAST(:code AS text)) || COALESCE(jsonb_build_object('redirectTo', 'http://127.0.0.1:' || (CAST(:approved AS json) -> 0 ->> 'callbackPort') || '/callback?approval_code=' || :code), '{}') END END AS answer
