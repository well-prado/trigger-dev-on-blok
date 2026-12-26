-- What a page that is open asks for again: how some events ended, and how many came since.
SELECT live_deliveries(:environmentId, CAST(:asked AS jsonb)) AS shown
