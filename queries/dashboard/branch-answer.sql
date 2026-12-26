-- What the form of a new branch is told.
SELECT CASE WHEN CAST(:problem AS text) IS NOT NULL THEN json_build_object('problem', json_build_object('fields', json_build_object('branchName', CAST(:problem AS text))))
  WHEN CAST(:existed AS boolean) THEN json_build_object('problem', json_build_object('fields', json_build_object('branchName', format('Branch "%s" already exists. You can archive it and create a new one with the same name.', CAST(:name AS text)))))
  ELSE json_build_object('toast', json_build_object('message', format('Branch "%s" created', CAST(:name AS text)), 'type', 'success'), 'redirectTo', CAST(:path AS text)) END AS answer
