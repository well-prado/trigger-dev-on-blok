-- What the keys page is told: a new key in full, this once, or why there is none.
SELECT CASE WHEN CAST(:problem AS text) IS NOT NULL THEN json_build_object('ok', false, 'error', CAST(:problem AS text))
  WHEN CAST(:action AS text) IN ('create', 'duplicate') THEN json_build_object('ok', true, 'action', CAST(:action AS text), 'apiKey', CAST(:plaintext AS text), 'name', CAST(:name AS text), 'toast', json_build_object('message', CAST(:said AS text), 'type', 'success'))
  ELSE json_build_object('ok', true, 'action', CAST(:action AS text), 'toast', json_build_object('message', CAST(:said AS text), 'type', 'success')) END AS answer
