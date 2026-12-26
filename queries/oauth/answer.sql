-- What a person's answer to an agent does. A null path: the code is not an agent's, or is over.
SELECT a.path, a.is_over AS "isOver" FROM (VALUES (1)) one (n)
LEFT JOIN answer_oauth(:code, :userId, CAST(:decision AS text), CAST(:state AS text), :issuer, CAST(:session AS text)) a ON true
