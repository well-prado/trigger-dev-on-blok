-- The code a person typed: from their app, or one of the ones to recover with.
SELECT COALESCE(NULLIF(btrim(:totpCode), ''), NULLIF(btrim(:recoveryCode), ''), '') AS code
