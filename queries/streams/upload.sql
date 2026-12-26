-- Keeps some lines of an upload to a stream, once each.
SELECT (a).* FROM upload_to_stream(:environmentId, :runId, :target, :name, COALESCE(CAST(:writer AS text), 'default'), COALESCE(CAST(:start AS text), '0'), CAST(:lines AS json)) a
