-- Makes them, each with its own key.
INSERT INTO environments (id, organization_id, project_id, member_id, slug, type, api_key_hash, api_key_sealed)
SELECT m.project_id || '_dev_' || right(replace(m.member_id, '-', ''), 12), p.organization_id, p.id, m.member_id, 'dev', 'DEVELOPMENT', k.value -> 'tokens' -> 0 ->> 'hash', c.value ->> 'ciphertext'
FROM (SELECT *, row_number() OVER (ORDER BY project_id, member_id) AS place FROM missing_dev_environments(:organizationId)) m
JOIN projects p ON p.id = m.project_id
JOIN json_array_elements(CAST(:keys AS json)) WITH ORDINALITY k (value, place) USING (place)
JOIN json_array_elements(CAST(:sealed AS json)) WITH ORDINALITY c (value, place) USING (place)
ON CONFLICT DO NOTHING
