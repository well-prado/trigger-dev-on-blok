-- An error in full; no row when nothing failed that way.
SELECT CAST(page AS jsonb) || jsonb_build_object('alertsEnabled', COALESCE(:store = 'clickhouse', false), 'organizationSlug', CAST(:organization AS text), 'projectParam', CAST(:project AS text), 'envParam', CAST(:environment AS text)) AS page
FROM error_shown(:environmentId, :fingerprint, CAST(:asked AS jsonb)) page WHERE page IS NOT NULL
