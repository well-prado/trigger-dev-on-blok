UPDATE worker_groups SET seen_at = now() WHERE id = :id RETURNING name
