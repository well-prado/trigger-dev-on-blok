-- Takes a variable's value out of one environment.
DELETE FROM environment_variables WHERE environment_id = :environmentId AND name = :name RETURNING name
