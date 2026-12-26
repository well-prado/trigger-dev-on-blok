-- A task will write to a stream of its run, of its parent's or of the first of its line.
SELECT (a).* FROM create_stream(:environmentId, :runId, :target, :name) a
