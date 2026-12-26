-- The root key of the environment, or of the one its branch comes from, sealed.
SELECT r.api_key_sealed AS sealed, 'tr_' || r.slug || '_' AS prefix, r.id FROM environments e JOIN environments r ON r.id = COALESCE(e.parent_id, e.id) WHERE e.id = :environmentId
