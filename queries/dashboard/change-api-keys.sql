-- Makes, copies, revokes or describes a key. The sentence says what happened or why nothing did.
SELECT c ->> 'problem' AS problem, c ->> 'said' AS said, c ->> 'name' AS name FROM change_api_keys(:environmentId, :asked, :userId, :hash, right(:plaintext, 4), COALESCE(lower(:privateIps) IN ('true', '1'), false)) c
