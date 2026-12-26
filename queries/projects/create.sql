-- A project with its four environments. The development one belongs to the person who made it.
WITH p AS (
  INSERT INTO projects (id, organization_id, external_ref, slug, name)
  VALUES (:id, :organizationId, :externalRef, :slug, :name)
  RETURNING *
), stages (ord, slug, type) AS (
  VALUES (1, 'dev', 'DEVELOPMENT'), (2, 'stg', 'STAGING'), (3, 'preview', 'PREVIEW'), (4, 'prod', 'PRODUCTION')
)
INSERT INTO environments (id, organization_id, project_id, member_id, slug, type, api_key_hash, api_key_sealed)
SELECT p.id || '_' || s.slug, p.organization_id, p.id,
  CASE WHEN s.type = 'DEVELOPMENT' THEN CAST(:memberId AS text) END,
  s.slug, s.type, k.value ->> 'hash', c.value ->> 'ciphertext'
FROM p
CROSS JOIN stages s
JOIN jsonb_array_elements(CAST(:keys AS jsonb)) WITH ORDINALITY k (value, ord) USING (ord)
JOIN jsonb_array_elements(CAST(:sealed AS jsonb)) WITH ORDINALITY c (value, ord) USING (ord)
