-- Gives the environment a new root key, and says so.
SELECT replace_root_key(:environmentId, :hash, :sealed, :atOnce = 'revoke') AS said
