-- Whether a queue can be put away, or why not.
SELECT COALESCE(archive_problem(:environmentId, :queue), '{"archivable": true}') AS answer
