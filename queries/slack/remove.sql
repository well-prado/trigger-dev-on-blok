-- Lets an organization's Slack go; no row when it had none.
SELECT true AS removed FROM (SELECT remove_slack(:organizationId) AS found OFFSET 0) done WHERE found
