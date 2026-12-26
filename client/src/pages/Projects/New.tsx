// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import OrganizationProjectsNew, { meta as metaOrganizationProjectsNew } from "~/routes/_app.orgs.$organizationSlug_.projects.new/route";

export default routePage("/orgs/:organizationSlug/projects/new", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug_.projects.new", key: "organizationProjectsNew", path: "/orgs/:organizationSlug/projects/new", component: OrganizationProjectsNew, meta: metaOrganizationProjectsNew },
]);
