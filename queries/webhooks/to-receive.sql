-- An address with all that is needed to read what came there; null when there is none. `waiter` is the end of the address a run gave out.
SELECT endpoint, endpoint ->> 'id' AS id, COALESCE(endpoint -> 'sealed', '[]') AS sealed FROM (SELECT webhook_to_receive(:opaqueId, split_part(CAST(:waiter AS text), '.', 1)) AS endpoint OFFSET 0) e
