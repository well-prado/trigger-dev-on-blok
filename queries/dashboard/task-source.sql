-- The file a task of the version that runs now is in, as workers/open-files@1 opens it. None when it is too long to show to a model.
SELECT json_build_object('files', COALESCE((SELECT json_agg(json_build_object('filePath', c.path, 'contents', c.contents)) FROM (
  SELECT c.path, c.contents FROM worker_files f JOIN code_files c ON c.id = f.file_id WHERE f.worker_id = current_worker(:environmentId) AND :task = ANY (f.tasks) AND length(c.contents) < 60000 ORDER BY c.path LIMIT 1
) c), '[]'))::text AS files
