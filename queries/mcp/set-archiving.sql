-- Sets when preview branches are archived by themselves.
SELECT rtrim(told ->> 'error', '.') AS problem FROM change_archiving(CAST(:asked AS jsonb) || '{"intent": "save"}', :userId) told
