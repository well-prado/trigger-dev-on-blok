-- The people of an organization, and what the one who looks may do to them.
SELECT team_shown(:organizationId, :userId) AS page,
  '{"buildInfo":{"appVersion":"v4.9.10","packageVersion":"4.9.10"},"isUsingPlugin":false,"isSsoUsingPlugin":false}'::json AS settings
