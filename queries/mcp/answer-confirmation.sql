-- What the page is told: the answer when it stands, and to look again when the question is gone.
SELECT CASE WHEN answer_mcp_confirmation(:id, :userId, :decision = 'approve') THEN json_build_object('approved', :decision = 'approve', 'denied', :decision = 'deny')
  ELSE json_build_object('redirectTo', '/mcp/confirm/' || :id) END AS answer
