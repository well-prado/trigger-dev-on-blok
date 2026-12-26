-- One action over many runs: what it was asked for, the runs it could do nothing with, and those it acted on or made. A replay
-- made new ones while it went on; a cancel acted on those of its dates, or of the runs chosen by hand.
WITH b AS (
  SELECT b, bulk_action_filters(b.filter) AS filters, GREATEST(1, COALESCE(CAST(substring(asked ->> 'page' FROM '^\d{1,6}$') AS integer), 1)) AS page, asked, COALESCE(asked ->> 'tab', '') = 'failed' AS on_failed,
    COALESCE(b.into_environment, b.environment_id) AS there, e.project_id, e.organization_id
  FROM bulk_actions b JOIN environments e ON e.id = b.environment_id, (SELECT CAST(:asked AS jsonb) AS asked) a WHERE b.id = :id AND b.environment_id = :environmentId
), ranged AS (
  SELECT b.*, CASE WHEN (b).type = 'REPLAY' THEN milliseconds((b).created_at) - 60000 ELSE COALESCE(CAST(filters ->> 'from' AS bigint), CASE WHEN filters ? 'runId' THEN COALESCE(chosen.first, milliseconds((b).created_at) - 604800000) ELSE 1 END) END AS since,
    CASE WHEN (b).type = 'REPLAY' THEN CASE WHEN (b).status <> 'PENDING' THEN milliseconds(COALESCE((b).completed_at, (b).moved_at)) + 60000 END ELSE COALESCE(CAST(filters ->> 'to' AS bigint), chosen.last) END AS until,
    is_of_person(there, :userId) AND EXISTS (SELECT 1 FROM environments e, json_array_elements(environment_choices(e.project_id, :userId)) c WHERE e.id = there AND (c ->> 'id' = there OR there = (b).environment_id)) AS seen
  FROM b LEFT JOIN LATERAL (SELECT milliseconds(min(r.created_at)) AS first, milliseconds(max(r.created_at)) + 1 AS last FROM runs r WHERE filters ? 'runId' AND r.environment_id = :environmentId AND r.id IN (SELECT jsonb_array_elements_text(filters -> 'runId'))) chosen ON true
), failures AS (
  SELECT f.*, row_number() OVER (ORDER BY f.run_id) AS place FROM bulk_action_failures f WHERE f.bulk_action_id = :id
)
SELECT json_build_object('bulkAction', json_build_object('friendlyId', (b).id, 'name', (b).name, 'status', (b).status, 'type', (b).type, 'createdAt', iso((b).created_at), 'completedAt', iso((b).completed_at), 'updatedAt', iso((b).moved_at),
    'totalCount', (b).total, 'successCount', (b).succeeded, 'failureCount', (b).failed, 'user', bulk_action_person((b).person_id), 'params', '{}'::json, 'project', json_build_object('id', project_id, 'organizationId', organization_id), 'filters', filters,
    'mode', CASE WHEN filters - '{rootOnly}' = jsonb_build_object('runId', filters -> 'runId') THEN 'selected' ELSE 'filter' END, 'replayVersion', (b).version, 'replayRegion', (b).region,
    'replayEnvironment', (SELECT environment_choice(e, :userId) FROM environments e WHERE e.id = (b).into_environment AND e.project_id = ranged.project_id),
    'failedItems', json_build_object('total', (b).failed, 'recorded', s.recorded, 'alreadyFinished', s."alreadyFinished", 'unclassified', s.unclassified, 'capped', s.capped, 'recordLimit', 1000, 'page', page, 'totalPages', GREATEST(1, CAST(ceil(s.recorded / 25.0) AS integer)),
      'items', COALESCE((SELECT json_agg(json_build_object('runId', f.run_id, 'taskIdentifier', r.task, 'error', f.reason, 'alreadyFinished', f.reason = 'Already finished') ORDER BY f.place) FROM failures f LEFT JOIN runs r ON r.id = f.run_id WHERE f.place > (page - 1) * 25 AND f.place <= page * 25), '[]'),
      'linkRunIds', COALESCE((SELECT json_agg(run_id ORDER BY place) FROM failures WHERE place <= 100), '[]'))),
  'runList', CASE WHEN seen AND NOT on_failed THEN runs_page(there, jsonb_strip_nulls(jsonb_build_object('bulkId', (b).id, 'from', CAST(since AS text), 'to', CAST(until AS text), 'cursor', asked ->> 'cursor', 'direction', asked ->> 'direction')), 25) END,
  'canSeeRuns', seen, 'runsFrom', since, 'runsTo', until, 'autoReloadPollIntervalMs', 1000, 'canAbort', true) AS page
FROM ranged CROSS JOIN LATERAL bulk_action_failures_split(b) s
