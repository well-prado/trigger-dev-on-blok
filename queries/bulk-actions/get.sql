-- One action of the environment.
SELECT bulk_action_shown(b) AS shown FROM bulk_actions b WHERE b.id = :id AND b.environment_id = :environmentId
