// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Agents from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.agents/route";
import AgentsAgentParam, { meta as metaAgentsAgentParam, shouldRevalidate as shouldRevalidateAgentsAgentParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.agents.$agentParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/agents/:agentParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.agents", key: "agents", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/agents", component: Agents },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.agents.$agentParam", key: "agentsAgentParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/agents/:agentParam", component: AgentsAgentParam, meta: metaAgentsAgentParam, shouldRevalidate: shouldRevalidateAgentsAgentParam },
]);
