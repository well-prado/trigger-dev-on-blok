-- A supervisor found nothing and waits: from now on `tell_of_ready` says when there is a run. A run made just before this is
-- found by the next look, a second later.
INSERT INTO followers (channel, until) VALUES ('supervisors', now() + interval '30 seconds')
ON CONFLICT (channel) DO UPDATE SET until = excluded.until WHERE followers.until < now() + interval '15 seconds'
