-- Makes a region the one of a project's runs. Always one row, with the status and the answer.
SELECT CAST(a.answer ->> 'status' AS integer) AS status, a.answer -> 'body' AS body FROM (SELECT choose_region(:userId, :projectRef, :region) AS answer OFFSET 0) a
