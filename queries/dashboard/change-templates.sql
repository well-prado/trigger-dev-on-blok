-- Saves the form of the test page as a template, or deletes one of the project.
WITH e AS (SELECT project_id FROM environments WHERE id = :environmentId),
made AS (INSERT INTO run_templates (project_id, task, trigger_source, label, payload, payload_type, options)
  SELECT e.project_id, :task, :triggerSource, btrim(:label), CASE WHEN CAST(:options AS jsonb) ? 'payloadType' THEN CAST(:payload AS jsonb) #>> '{}' ELSE CAST(:payload AS jsonb)::text END, COALESCE(CAST(:options AS jsonb) ->> 'payloadType', 'application/json'), :options FROM e WHERE :action = 'create-template' RETURNING label),
gone AS (DELETE FROM run_templates t USING e WHERE t.project_id = e.project_id AND t.id = :templateId AND :action = 'delete-template' RETURNING t.id)
SELECT (SELECT label FROM made) AS label, EXISTS (SELECT 1 FROM made) OR EXISTS (SELECT 1 FROM gone) AS done
