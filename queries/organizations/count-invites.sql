-- How many letters a call may send: each counts toward the limits of the organization and of the person.
SELECT json_array_length(CAST(:emails AS json)) AS n
