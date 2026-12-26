-- What a person approved is done to an alert of an environment, or why it cannot be done.
SELECT problem FROM change_monitoring_alert(:environmentId, :userId, :alertId, CAST(:change AS json))
