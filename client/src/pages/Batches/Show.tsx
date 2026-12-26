// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Batches, { meta as metaBatches } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.batches/route";
import BatchesBatchParam, { meta as metaBatchesBatchParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.batches.$batchParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/batches/:batchParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.batches", key: "batches", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/batches", component: Batches, meta: metaBatches },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.batches.$batchParam", key: "batchesBatchParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/batches/:batchParam", component: BatchesBatchParam, meta: metaBatchesBatchParam },
]);
