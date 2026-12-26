-- Forgets the latest signal of a name, and says how it was answered.
SELECT (a).* FROM clear_signal(:environmentId, CAST(:asked AS json)) a
