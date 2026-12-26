-- The files its next step needs in another environment.
SELECT id, "from", "to" FROM bulk_action_files(:id, 100)
