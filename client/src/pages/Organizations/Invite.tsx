// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import OrganizationInvite, { meta as metaOrganizationInvite } from "~/routes/_app.orgs.$organizationSlug.invite/route";

export default routePage("/orgs/:organizationSlug/invite", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.invite", key: "organizationInvite", path: "/orgs/:organizationSlug/invite", component: OrganizationInvite, meta: metaOrganizationInvite },
]);
