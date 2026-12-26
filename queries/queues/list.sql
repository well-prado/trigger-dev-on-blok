-- A page of the queues of an environment, by name; a limit is none.
SELECT json_build_object('data', COALESCE((SELECT json_agg(queue_message(p.q) ORDER BY p.place) FROM (
    SELECT q, row_number() OVER (ORDER BY regexp_replace(q.name, '^task/', ''), q.name) AS place FROM queues q WHERE q.environment_id = :environmentId AND q.name NOT LIKE 'limit/%'
  ) p WHERE p.place > (:page - 1) * LEAST(:perPage, 100) AND p.place <= :page * LEAST(:perPage, 100)), '[]'),
  'pagination', json_build_object('currentPage', :page, 'totalPages', ceil(count(*) / CAST(LEAST(:perPage, 100) AS numeric)), 'count', count(*))) AS queues
FROM queues WHERE environment_id = :environmentId AND name NOT LIKE 'limit/%'
