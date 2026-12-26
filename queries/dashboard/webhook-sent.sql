-- What a person is told who sent an event to an address.
SELECT webhook_sent(:endpointId, CAST(:came AS json), CAST(:problem AS text), CAST(ROW(CAST(:status AS integer), '', CAST(:body AS text)) AS answer), CASE WHEN CAST(:redirect AS text) = 'false' THEN NULL ELSE CAST(:path AS text) END) AS said
