-- One page of the errors of an environment.
SELECT CAST(errors_shown(:environmentId, CAST(:asked AS jsonb)) AS jsonb) || jsonb_build_object('alertsEnabled', COALESCE(:store = 'clickhouse', false), 'organizationSlug', CAST(:organization AS text), 'projectParam', CAST(:project AS text), 'envParam', CAST(:environment AS text)) AS page
