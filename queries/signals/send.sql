-- Sends a signal, and says how it was answered.
SELECT (a).* FROM send_signal(:environmentId, CAST(:asked AS json)) a
