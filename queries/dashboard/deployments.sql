-- The deployments of an environment, a page at a time.
SELECT deployments_page(e, CAST(:asked AS jsonb), known_timezone(:timezone)) || jsonb_build_object('showActivity', COALESCE(:showActivity, '') = 'true') AS page FROM environments e WHERE e.id = :environmentId
