-- Turns a channel on or off, takes it away or changes where it goes. No row when the project has none like that.
SELECT CASE WHEN toast IS NOT NULL THEN json_build_object('type', 'success', 'message', toast) END AS toast, leads, problem FROM change_channel(:environmentId, CAST(:said AS json), CAST(:forms AS json) -> 0, CAST(:addresses AS json) -> 0)
