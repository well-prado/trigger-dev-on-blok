// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/deeplinkPages.ts.
export type DeeplinkTarget = {
  landing: string;
  prefix: string;
};

function page(name: string): DeeplinkTarget {
  return { landing: name, prefix: name };
}

export const ENV_PAGE_TARGETS: ReadonlyMap<string, DeeplinkTarget> = new Map([
  ["agents", page("agents")],
  ["alerts", page("alerts")],
  ["apikeys", page("apikeys")],
  ["batches", page("batches")],
  ["branches", page("branches")],
  ["bulk-actions", page("bulk-actions")],
  ["concurrency", page("concurrency")],
  ["concurrency-limits", page("concurrency-limits")],
  ["dashboards", page("dashboards")],
  ["deployments", page("deployments")],
  ["dev-branches", page("dev-branches")],
  ["environment-variables", page("environment-variables")],
  ["errors", page("errors")],
  ["limits", page("limits")],
  ["logs", page("logs")],
  ["models", page("models")],
  ["oidc", page("oidc")],
  ["playground", page("playground")],
  ["prompts", page("prompts")],
  ["query", page("query")],
  ["queues", page("concurrency")],
  ["regions", page("regions")],
  ["runs", page("runs")],
  ["schedules", page("schedules")],
  ["security-notices", page("security-notices")],
  ["session-upgrades", page("session-upgrades")],
  ["sessions", page("sessions")],
  ["settings", page("settings")],
  ["tasks", { landing: "", prefix: "tasks" }],
  ["test", page("test")],
  ["trusted-publishing", page("trusted-publishing")],
  ["waitpoints", { landing: "waitpoints/tokens", prefix: "waitpoints/tokens" }],
  ["webhooks", page("webhooks")],
]);
