-- Turns an address on or off. What a person turned off stays so when the code comes again.
UPDATE webhook_endpoints e SET is_declared = CASE WHEN :on THEN true ELSE is_declared END, turned_off_at = CASE WHEN :on THEN NULL ELSE COALESCE(turned_off_at, now()) END, updated_at = now()
WHERE e.id = (find_webhook(:environmentId, :named)).id
RETURNING webhook_described(e, :origin) AS endpoint
