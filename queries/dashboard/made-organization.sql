-- Gives a new organization the picture of its company's site.
WITH site AS (
  SELECT substring(btrim(:companyUrl) FROM '^(?:[a-zA-Z][a-zA-Z0-9+.-]*://)?([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?:[:/?#]|$)') AS domain
)
INSERT INTO dashboard_organizations (organization_id, avatar)
SELECT :organizationId, jsonb_build_object('type', 'image', 'url', 'https://www.google.com/s2/favicons?domain=' || domain || '&sz=128') FROM site WHERE domain IS NOT NULL ON CONFLICT DO NOTHING
