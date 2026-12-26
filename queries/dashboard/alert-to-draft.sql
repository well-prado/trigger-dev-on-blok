-- Where an alert is to be made and the channels it can tell there.
SELECT json_build_object('organizationId', e.organization_id, 'projectId', e.project_id, 'environmentId', e.id) AS place, ARRAY(SELECT c.id FROM usable_channels(e.id) c) AS channels FROM environments e WHERE e.id = :environmentId
