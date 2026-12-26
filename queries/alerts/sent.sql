-- Closes an alert that was sent; `answer` is null when it was not.
UPDATE alerts SET state = 'sent', due_at = NULL, tries = tries + 1, problem = NULL, ended_at = now() WHERE id = :id AND state = 'pending' AND CAST(:answer AS text) IS NOT NULL
