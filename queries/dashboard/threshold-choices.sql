-- What the dialog that upgrades sessions offers.
SELECT threshold_choices(:environmentId, NULLIF(CAST(:task AS text), ''), :userId) AS choices
