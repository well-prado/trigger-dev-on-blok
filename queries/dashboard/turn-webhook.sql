-- Turns an address on or off. What a person turned off stays so when the code comes again.
UPDATE webhook_endpoints e SET is_declared = is_declared OR a.is_on, turned_off_at = CASE WHEN NOT a.is_on THEN COALESCE(turned_off_at, now()) END, updated_at = now()
FROM (SELECT CAST(:intent AS text) = 'enable-endpoint' AS is_on) a WHERE e.id = :id
RETURNING json_build_object('type', 'success', 'message', e.declared_id || CASE WHEN a.is_on THEN ' enabled' ELSE ' disabled' END) AS toast
