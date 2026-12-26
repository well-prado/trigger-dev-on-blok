// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Sessions from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.sessions/route";
import SessionsSessionParam, { meta as metaSessionsSessionParam, shouldRevalidate as shouldRevalidateSessionsSessionParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.sessions.$sessionParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/sessions/:sessionParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.sessions", key: "sessions", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/sessions", component: Sessions },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.sessions.$sessionParam", key: "sessionsSessionParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/sessions/:sessionParam", component: SessionsSessionParam, meta: metaSessionsSessionParam, shouldRevalidate: shouldRevalidateSessionsSessionParam },
]);
