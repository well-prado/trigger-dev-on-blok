-- Keeps what runs measured, on its way to ClickHouse. Gives how many named an environment that is here.
SELECT CAST(store_run_metrics(CAST(:rows AS json)) AS integer) AS stored
