// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Webhooks from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks/route";
import WebhooksEndpointsEndpointParam, { meta as metaWebhooksEndpointsEndpointParam, shouldRevalidate as shouldRevalidateWebhooksEndpointsEndpointParam } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks.endpoints.$endpointParam/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/webhooks/endpoints/:endpointParam", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks", key: "webhooks", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/webhooks", component: Webhooks },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks.endpoints.$endpointParam", key: "webhooksEndpointsEndpointParam", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/webhooks/endpoints/:endpointParam", component: WebhooksEndpointsEndpointParam, meta: metaWebhooksEndpointsEndpointParam, shouldRevalidate: shouldRevalidateWebhooksEndpointsEndpointParam },
]);
