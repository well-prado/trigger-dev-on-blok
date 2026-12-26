-- Whether a person runs this server.
SELECT EXISTS (SELECT FROM admins WHERE user_id = :userId) AS admin
