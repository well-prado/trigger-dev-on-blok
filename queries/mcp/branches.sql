-- One page of the branches of an environment that has them.
SELECT p.page -> 'branches' AS branches, p.page -> 'currentPage' AS "currentPage", p.page -> 'totalPages' AS "totalPages"
FROM environments e CROSS JOIN LATERAL (SELECT branches_page(e.id, e.type, :userId, CAST(:asked AS jsonb)) AS page) p WHERE e.id = :environmentId
