// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Playground, { meta as metaPlayground } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.playground/route";
import PlaygroundAgentParam, { meta as metaPlaygroundAgentParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.playground.$agentParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/playground/:agentParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.playground", key: "playground", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/playground", component: Playground, meta: metaPlayground },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.playground.$agentParam", key: "playgroundAgentParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/playground/:agentParam", component: PlaygroundAgentParam, meta: metaPlaygroundAgentParam },
]);
