-- The kind of environment a branch is asked for, with the key made for it.
SELECT CASE :environment WHEN 'development' THEN 'DEVELOPMENT' ELSE 'PREVIEW' END AS type, CASE :environment WHEN 'development' THEN CAST(:development AS jsonb) ELSE CAST(:preview AS jsonb) END AS made
