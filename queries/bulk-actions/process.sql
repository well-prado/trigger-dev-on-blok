-- One step of it, and if there is another. `copied` are the runs whose payload was copied for it.
SELECT move_bulk_action(:id, 100, ARRAY(SELECT jsonb_array_elements_text(CAST(:copied AS jsonb)))) AS more
