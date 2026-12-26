-- Makes the tables of the next days and drops those past the time kept, and the calls to models of more than a year.
SELECT keep_run_events(CAST(:days AS integer)) AS dropped, keep_llm_calls(10000) AS calls
