-- Up to where the events of the cloud were read.
SELECT COALESCE((SELECT after FROM sandbox_cursor WHERE team = :team), 0) AS after
