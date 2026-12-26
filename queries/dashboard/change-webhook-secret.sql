-- Forgets the secret of an address, or that its provider sent it, or keeps what its provider must say to have it proven.
SELECT change_webhook_secret(:id, :intent, CAST(:sealed AS text))
