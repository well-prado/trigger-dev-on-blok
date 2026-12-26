-- What a listener does not have yet of the signals of its environment.
SELECT look_at_signals(:environmentId, CAST(:lastSeen AS text), CAST(:wait AS text)) AS answer
