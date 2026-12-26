INSERT INTO files (key, content_type, body) VALUES (:key, COALESCE(CAST(:contentType AS text), 'application/octet-stream'), convert_to(COALESCE(CAST(:body AS text), ''), 'UTF8'))
ON CONFLICT (key) DO UPDATE SET content_type = excluded.content_type, body = excluded.body, updated_at = now()
