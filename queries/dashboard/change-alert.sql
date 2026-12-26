-- What a person does to an alert of the list, or to a channel when there are only channels: what to say of it, or why it cannot
-- be done. No row when there is none like that.
SELECT CASE WHEN toast IS NOT NULL THEN json_build_object('type', 'success', 'message', toast) END AS toast, problem FROM change_listed_alert(:environmentId, :userId, CAST(:said AS json), :store)
