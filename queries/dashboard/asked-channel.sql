-- What the form of a channel says of where it goes, in a list that is empty when nothing of that is to change.
SELECT CASE WHEN said ->> 'action' = 'update' THEN json_build_array(json_build_object('type', said ->> 'type', 'value', COALESCE(said ->> 'channelValue', ''), 'integrationId', NULLIF(said ->> 'integrationId', ''))) ELSE '[]' END AS forms FROM (SELECT CAST(:said AS json) AS said) s
