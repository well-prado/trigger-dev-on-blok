-- An item whose idempotency key gave it a run that already ended counts as ended too.
SELECT id, CAST(count_ended_items(id) AS text) AS counted FROM batches WHERE id = :id
