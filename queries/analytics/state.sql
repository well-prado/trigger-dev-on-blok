-- Whether the tables in ClickHouse are made, as this version makes them, and kept up.
SELECT EXISTS (SELECT FROM analytics WHERE version >= :version AND copied_at > now() - interval '1 day') AS ready
