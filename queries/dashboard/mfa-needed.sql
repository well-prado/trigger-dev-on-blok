-- What the security page says to whom a page sent there; nothing to say once their second factor is on.
SELECT CASE WHEN NOT has_mfa(:userId) THEN '{"type":"error","message":"Your organization requires multi-factor authentication for that page. Set it up to continue."}'::json END AS toast
