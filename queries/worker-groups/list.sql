-- Every group, the oldest first.
SELECT COALESCE(json_agg(group_message(g) ORDER BY g.created_at), '[]') AS groups FROM worker_groups g
