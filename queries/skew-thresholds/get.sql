-- The skew protection thresholds of an environment, and its current version.
SELECT CAST(skew_message(:environmentId) AS text) AS shown
