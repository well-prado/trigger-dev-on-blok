-- Where a person who connects Slack goes; no row when the project is not theirs.
SELECT made ->> 'to' AS "to", CASE WHEN CAST(made ->> 'connected' AS boolean) THEN 'Successfully connected your Slack workspace' END AS said
FROM (SELECT connect_slack(:userId, :organization, :project, :environment, :page, CAST(:returnTo AS text), COALESCE(CAST(:reinstall AS text) = 'true', false), :state, :browser, :asks) AS made OFFSET 0) visit WHERE made IS NOT NULL
