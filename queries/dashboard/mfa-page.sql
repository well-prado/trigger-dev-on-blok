-- Where a person must go before a page or an action, when an organization asks for their second factor; else where the page itself leads, if it does.
SELECT COALESCE(mfa_page(:userId, CAST(:action AS text), CAST(:organizationId AS text), CAST(:token AS text),
  :path || COALESCE((SELECT '?' || string_agg(url_encoded(key) || '=' || url_encoded(value), '&') FROM json_each_text(CAST(:asked AS json))), '')), CAST(:otherwise AS text)) AS path
