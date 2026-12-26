-- A waitpoint token for its page.
SELECT json_build_object('waitpoint', waitpoint_shown(w, :origin)) AS page FROM waitpoints w WHERE w.id = :id AND w.environment_id = :environmentId AND w.type = 'MANUAL'
