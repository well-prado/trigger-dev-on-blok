-- One log of the environment by its id: trace, span, run and start.
SELECT CAST(log AS text) AS log, about FROM log_shown(:environmentId, :id)
