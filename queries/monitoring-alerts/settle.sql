-- Writes what an evaluation found and tells the channels, if nobody else has the alert by now.
SELECT settle_monitoring_alert(:id, :lease, CAST(:found AS json)) AS settled
