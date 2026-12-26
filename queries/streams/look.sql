-- What a reader of a stream does not have yet; no row when the environment has no such run.
SELECT answer FROM (SELECT look_at_stream(:environmentId, :runId, :name, CAST(:lastSeen AS text), CAST(:wait AS text)) AS answer) l WHERE answer IS NOT NULL
