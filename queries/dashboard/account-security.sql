-- How long a person stays signed in, and their second factor.
SELECT json_build_object('user', dashboard_user(:userId), 'sessionDuration', dashboard_user(:userId) -> 'sessionDuration', 'orgCapSeconds', NULL, 'mfaRequired', asks_for_mfa(:userId) IS NOT NULL,
  'sessionDurationOptions', '[{"value":300,"label":"5 minutes"},{"value":1800,"label":"30 minutes"},{"value":3600,"label":"1 hour"},{"value":86400,"label":"1 day"},{"value":2592000,"label":"30 days"},{"value":15778476,"label":"6 months"},{"value":31556952,"label":"1 year"}]'::json) AS page
