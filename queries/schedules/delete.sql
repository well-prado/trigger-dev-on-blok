DELETE FROM schedules WHERE id = (SELECT f.id FROM find_schedule(:environmentId, :wanted) f) RETURNING id
