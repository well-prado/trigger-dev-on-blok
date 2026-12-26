-- Takes away who the form no longer names.
SELECT drop_error_alerts(:environmentId, CAST(:said AS jsonb)) AS dropped
