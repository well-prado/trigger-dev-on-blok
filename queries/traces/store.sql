-- Keeps the spans and logs of an export. Gives back how many were of runs that are here.
SELECT store_run_events(CAST(:rows AS json)) AS stored
