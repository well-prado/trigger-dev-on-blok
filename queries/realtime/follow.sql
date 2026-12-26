-- Somebody follows a channel from now on, so its changes are told.
SELECT follow(:channel) IS NULL AS followed
