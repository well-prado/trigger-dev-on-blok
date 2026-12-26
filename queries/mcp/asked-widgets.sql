-- The widgets an agent gave a new dashboard, or none.
SELECT COALESCE(CAST(:asked AS jsonb) -> 'widgets', '[]') AS widgets
