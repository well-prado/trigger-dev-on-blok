-- The variables of a project, or one of them, in the environments a person sees; the values stay sealed.
SELECT k.known, k.sealed FROM environments e CROSS JOIN LATERAL variables_known(e, :userId, :name) k WHERE e.id = :environmentId
