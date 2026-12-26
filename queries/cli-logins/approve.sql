-- Approves a CLI login once; no row when it is unknown, old or already approved.
UPDATE cli_logins SET approved_by = :userId, approval_hash = :approvalHash
WHERE code_hash = :codeHash AND approved_by IS NULL AND created_at > now() - interval '10 minutes'
RETURNING callback_port AS "callbackPort"
