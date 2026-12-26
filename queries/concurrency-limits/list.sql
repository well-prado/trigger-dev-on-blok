-- A page of the limits of an environment, by name. The own limit of a task counts only while it has bounds.
SELECT json_build_object('data', COALESCE((SELECT json_agg(limit_message(p.q) ORDER BY p.place) FROM (
    SELECT q, row_number() OVER (ORDER BY q.name) AS place FROM queues q WHERE q.environment_id = :environmentId AND is_listed_limit(q)
  ) p WHERE p.place > (:page - 1) * :perPage AND p.place <= :page * :perPage), '[]'),
  'pagination', json_build_object('currentPage', :page, 'totalPages', ceil(count(*) / CAST(:perPage AS numeric)), 'count', count(*))) AS limits
FROM queues q WHERE environment_id = :environmentId AND is_listed_limit(q)
