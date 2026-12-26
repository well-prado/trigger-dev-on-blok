-- Which of these names already have a value in the environment.
SELECT name FROM environment_variables
WHERE environment_id = :environmentId AND name IN (SELECT jsonb_array_elements_text(CAST(:names AS jsonb)))
ORDER BY name
