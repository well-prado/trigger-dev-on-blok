-- The events up to here were taken in.
INSERT INTO sandbox_cursor (team, after) VALUES (:team, CAST(:after AS bigint)) ON CONFLICT (team) DO UPDATE SET after = GREATEST(sandbox_cursor.after, excluded.after)
