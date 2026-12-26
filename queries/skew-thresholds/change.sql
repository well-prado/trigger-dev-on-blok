-- Sets a threshold, or clears it without a version. Always one row: what is set now, or why nothing changed. `credential` names the key in the history.
WITH done AS MATERIALIZED (SELECT change_skew_threshold(:environmentId, COALESCE(CAST(:task AS text), ''), :version, 'api') AS answer)
SELECT CAST(answer ->> 'status' AS integer) AS status, answer ->> 'problem' AS problem, sign_threshold_changes(:environmentId, NULL, :credential) FROM done
