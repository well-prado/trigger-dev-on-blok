-- Changes what the account page keeps of a person. A new address needs a mail to confirm it.
SELECT success, error, "to" FROM change_account(:userId, CAST(:said AS jsonb), :hash, CAST(:permitted AS boolean))
WHERE CAST(:mail AS boolean) OR COALESCE(CAST(:said AS jsonb) ->> 'action', '') NOT IN ('update-email', 'resend-email-change')
UNION ALL SELECT false, 'This server can''t send emails yet, so it can''t confirm a new address.', NULL
WHERE NOT CAST(:mail AS boolean) AND CAST(:said AS jsonb) ->> 'action' IN ('update-email', 'resend-email-change')
