-- Whether the sign-in form asks for a link, and the address it goes to.
SELECT CASE WHEN email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254 AND :action IS DISTINCT FROM 'reset' AND CAST(:permitted AS boolean) AND CAST(:mail AS boolean) THEN json_build_array(email) ELSE '[]' END AS send FROM (SELECT lower(btrim(:email)) AS email) a
