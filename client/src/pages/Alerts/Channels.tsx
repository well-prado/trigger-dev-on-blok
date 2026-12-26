// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import Organization, { shouldRevalidate as shouldRevalidateOrganization } from "~/routes/_app.orgs.$organizationSlug/route";
import Project from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam/route";
import Environment, { shouldRevalidate as shouldRevalidateEnvironment } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route";
import Alerts, { meta as metaAlerts } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts/route";
import AlertsChannels, { meta as metaAlertsChannels } from "~/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts.channels/route";

export default routePage("/orgs/:organizationSlug/projects/:projectParam/env/:envParam/alerts/channels", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.$organizationSlug", key: "organization", path: "/orgs/:organizationSlug", component: Organization, shouldRevalidate: shouldRevalidateOrganization },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam", key: "project", path: "/orgs/:organizationSlug/projects/:projectParam", component: Project },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam", key: "environment", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam", component: Environment, shouldRevalidate: shouldRevalidateEnvironment },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts", key: "alerts", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/alerts", component: Alerts, meta: metaAlerts },
  { id: "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts.channels", key: "alertsChannels", path: "/orgs/:organizationSlug/projects/:projectParam/env/:envParam/alerts/channels", component: AlertsChannels, meta: metaAlertsChannels },
]);
