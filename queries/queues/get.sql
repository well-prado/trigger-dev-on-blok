-- A queue as the API shows it, by its id or by the name of its task or its own.
SELECT queue_message(q) AS queue FROM find_queue(:environmentId, :type, :name) q
