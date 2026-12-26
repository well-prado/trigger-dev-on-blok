-- The question to name: the one kept, when the page says which, whatever else it sent.
SELECT CASE WHEN COALESCE(CAST(:id AS text), '') = '' THEN :query ELSE (SELECT query FROM dashboard_questions WHERE id = :id AND organization_id = :organizationId AND person_id = :userId) END AS query
