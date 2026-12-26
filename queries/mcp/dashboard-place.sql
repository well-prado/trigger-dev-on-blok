-- Where a dashboard is shown.
SELECT :origin || environment_path(:environmentId) || '/dashboards/custom/' || CAST(:id AS text) AS url
