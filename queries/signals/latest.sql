-- The latest signal of a name, as it is answered.
SELECT (a).* FROM latest_signal(:environmentId, :name, CAST(:task AS text), CAST(:includeUntasked AS text)) a
