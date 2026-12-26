-- One change to a dashboard; what is null stays as it is.
SELECT change_dashboard(e.organization_id, :dashboardId, :revision, regexp_replace(:title, '^\s+|\s+$', '', 'g'), :description,
  CAST(:replaced AS jsonb), CAST(:added AS jsonb) -> 0, CAST(:changed AS jsonb) -> 0, :removed) AS done
FROM environments e WHERE e.id = :environmentId
