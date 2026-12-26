-- Runs the windows whose time is over.
SELECT close_due_windows(CAST(:most AS integer)) AS closed
