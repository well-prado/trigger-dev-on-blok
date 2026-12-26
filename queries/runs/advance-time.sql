-- Moves on what is due with nobody calling: delays, TTLs, waits, silent workers and the children of canceled runs.
SELECT advance_time(CAST(:most AS integer)) AS advanced
