-- Adds one part to a stream.
SELECT (a).* FROM append_to_stream(:environmentId, :runId, :target, :name, :part, CAST(:partId AS text)) a
