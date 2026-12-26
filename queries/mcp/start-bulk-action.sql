-- Makes the action over many runs that a person approved, or says why not.
SELECT id, message AS problem, 'Started. ' || (SELECT total FROM bulk_actions b WHERE b.id = s.id) || ' runs matched when it was made.' AS said
FROM start_bulk_action(:environmentId, :action, CAST(:name AS text), CAST(:region AS text), CAST(:filter AS jsonb), :userId, jsonb_build_object('notifies', COALESCE(CAST(:notifies AS boolean), false))) s
