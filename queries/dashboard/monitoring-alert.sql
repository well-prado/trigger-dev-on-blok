-- An alert of the environment as its page needs it; no row when it has none like that.
SELECT o.opened FROM (SELECT monitoring_alert_opened(:environmentId, :alert) AS opened) o WHERE o.opened IS NOT NULL
