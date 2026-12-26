// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import WaitpointsTokens, { meta as metaWaitpointsTokens } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.tokens/route";
import WaitpointsTokensWaitpointParam, { meta as metaWaitpointsTokensWaitpointParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.tokens.$waitpointParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/waitpoints/tokens/:waitpointParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.tokens", key: "waitpointsTokens", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/waitpoints/tokens", component: WaitpointsTokens, meta: metaWaitpointsTokens },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.waitpoints.tokens.$waitpointParam", key: "waitpointsTokensWaitpointParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/waitpoints/tokens/:waitpointParam", component: WaitpointsTokensWaitpointParam, meta: metaWaitpointsTokensWaitpointParam },
]);
