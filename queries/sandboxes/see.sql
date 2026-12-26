-- Takes in events of the cloud, in their order, and gives what each needs next, as the job to queue.
SELECT n.name, n.queue FROM json_array_elements(CAST(:events AS json)) WITH ORDINALITY e (event, place) CROSS JOIN LATERAL see_sandbox(e.event) n WHERE n.queue IS NOT NULL ORDER BY e.place
