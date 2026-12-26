SELECT content_type AS "contentType", convert_from(body, 'UTF8') AS body FROM files WHERE key = :key
