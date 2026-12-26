-- Writes, changes, takes away or brings back an override, or moves `current` to another version of the code.
SELECT missing, problem, version FROM change_prompt(:environmentId, :slug, :what, CAST(:options AS jsonb), NULL)
