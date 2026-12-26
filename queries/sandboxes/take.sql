-- Takes ready runs and says what each needs of the cloud, as the job to queue.
SELECT name, queue FROM take_for_sandboxes(CAST(:most AS integer))
