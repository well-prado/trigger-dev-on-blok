// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import EnvironmentVariables, { meta as metaEnvironmentVariables, shouldRevalidate as shouldRevalidateEnvironmentVariables } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.environment-variables/route";
import EnvironmentVariablesKeyKeyParam, { meta as metaEnvironmentVariablesKeyKeyParam, shouldRevalidate as shouldRevalidateEnvironmentVariablesKeyKeyParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.environment-variables.key.$keyParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/environment-variables/key/:keyParam/new", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.environment-variables", key: "environmentVariables", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/environment-variables", component: EnvironmentVariables, meta: metaEnvironmentVariables, shouldRevalidate: shouldRevalidateEnvironmentVariables },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.environment-variables.key.$keyParam", key: "environmentVariablesKeyKeyParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/environment-variables/key/:keyParam", component: EnvironmentVariablesKeyKeyParam, meta: metaEnvironmentVariablesKeyKeyParam, shouldRevalidate: shouldRevalidateEnvironmentVariablesKeyKeyParam },
]);
