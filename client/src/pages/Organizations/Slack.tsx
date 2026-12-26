// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import OrganizationSettings from "~/routes/_app.orgs.$organizationSlug.settings/route";
import OrganizationSettingsIntegrationsSlack, { meta as metaOrganizationSettingsIntegrationsSlack } from "~/routes/_app.orgs.$organizationSlug.settings.integrations.slack";

export default routePage("/orgs/:organizationSlug/settings/integrations/slack", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.settings", key: "organizationSettings", path: "/orgs/:organizationSlug/settings", component: OrganizationSettings },
  { id: "routes/_app.orgs.$organizationSlug.settings.integrations.slack", key: "organizationSettingsIntegrationsSlack", path: "/orgs/:organizationSlug/settings/integrations/slack", component: OrganizationSettingsIntegrationsSlack, meta: metaOrganizationSettingsIntegrationsSlack },
]);
