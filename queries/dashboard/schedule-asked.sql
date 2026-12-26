-- What the form of a schedule left empty, as nothing.
SELECT NULLIF(CAST(:window AS text), '') AS window, NULLIF(CAST(:id AS text), '') AS id, NULLIF(CAST(:key AS text), '') AS key
