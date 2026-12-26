INSERT INTO cli_logins (code_hash, code_challenge, callback_port, requester_ip)
VALUES (:codeHash, :codeChallenge, CAST(:callbackPort AS integer), :requesterIp)
RETURNING CASE WHEN callback_port IS NULL THEN 'paste' ELSE 'callback' END AS approval
