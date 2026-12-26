-- What agents may do in an organization, for the person who looks. Where the MCP server is off, or a second factor is asked first,
-- `path` is where to go instead. `asked` is what the address says.
SELECT access_page(:organizationId, :userId, CAST(:tools AS json), NULLIF(CAST(:asked AS json) ->> 'connections', '')) AS page,
  CASE WHEN CAST(:enabled AS text) = 'true' THEN mfa_page(:userId, 'organizationSecurity', :organizationId, CAST(:token AS text), CAST(:home AS text) || '/settings/access') ELSE CAST(:home AS text) END AS path
