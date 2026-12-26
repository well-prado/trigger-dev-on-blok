// The requests both servers get, in this order. Written from the original's routes and its schemas, not from our workflows.
import type { World } from "./world.ts";

export type Ask = { name: string; method: string; path: string; as?: keyof World | "none" | "garbage"; body?: unknown; raw?: string; headers?: Record<string, string> };
type Route = { method: string; path: string; as?: Ask["as"]; body?: object; /** Bodies whose fields are also spoiled one by one. */ spoil?: boolean; headers?: Record<string, string> };

/** `{name}` in a path or a body is what the world calls so. */
export const fill = (text: string, world: World) => text.replace(/\{(\w+)\}/g, (all, name: string) => world[name] ?? all);

// ---- One call of each route as its clients make it: first those that only read, then those that change something.
const READS: string[] = `
/api/v1/whoami|key
/api/v1/whoami|pat
/api/v2/whoami|pat
/api/v2/whoami|key
/api/v1/runs
/api/v1/runs?page[size]=2
/api/v1/runs?filter[status]=COMPLETED
/api/v1/runs?filter[status]=COMPLETED,FAILED
/api/v1/runs?filter[status]=NOPE
/api/v1/runs?filter[taskIdentifier]=work
/api/v1/runs?filter[tag]=red
/api/v1/runs?filter[version]={version}
/api/v1/runs?filter[batch]={batch}
/api/v1/runs?filter[isTest]=true
/api/v1/runs?filter[isTest]=maybe
/api/v1/runs?filter[createdAt][period]=1d
/api/v1/runs?filter[createdAt][period]=nope
/api/v1/runs?filter[createdAt][from]=abc
/api/v1/runs?filter[queue]=custom/narrow
/api/v1/runs?filter[queue]=task/work
/api/v1/runs?filter[machine]=small-2x
/api/v1/runs?filter[machine]=huge
/api/v1/runs?page[size]=0
/api/v1/runs?page[size]=101
/api/v1/runs?page[size]=abc
/api/v1/runs?page[after]=run_nope
/api/v1/projects/{projectRef}/runs|pat
/api/v1/projects/{projectRef}/runs?filter[env]=dev|pat
/api/v1/projects/{projectRef}/runs?filter[env]=dev,prod&page[size]=3|pat
/api/v1/projects/{projectRef}/runs?filter[env]=nope|pat
/api/v3/runs/{done}
/api/v3/runs/{failed}
/api/v3/runs/{executing}
/api/v3/runs/{canceled}
/api/v3/runs/{delayed}
/api/v3/runs/{inProd}|prodKey
/api/v3/runs/{inProd}
/api/v3/runs/{strangerRun}
/api/v3/runs/run_nope
/api/v3/runs/{done}|jwtAll
/api/v3/runs/{done}|jwtRun
/api/v3/runs/{failed}|jwtRun
/api/v3/runs/{done}|jwtNone
/api/v1/runs/{done}/result
/api/v1/runs/{failed}/result
/api/v1/runs/{executing}/result
/api/v1/runs/run_nope/result
/api/v1/runs/{done}/metadata
/api/v1/runs/{failed}/metadata
/api/v1/runs/run_nope/metadata
/api/v1/runs/{done}/metadata|jwtRun
/api/v1/runs/{done}/project|pat
/api/v1/runs/{strangerRun}/project|strangerPat
/api/v1/runs/run_nope/project|pat
/api/v1/runs/{done}/events
/api/v1/runs/run_nope/events
/api/v1/runs/{done}/trace
/api/v1/runs/{failed}/trace
/api/v1/runs/run_nope/trace
/api/v1/runs/{done}/spans/abc
/api/v1/runs/{done}/packets/payload
/api/v1/runs/{done}/packets/nope
/api/v1/runs/{done}/logs/download
/api/v1/runs/{done}/waitpoints/waitpoint_nope/output
/api/v1/batches/{batch}
/api/v2/batches/{batch}
/api/v1/batches/batch_nope
/api/v2/batches/batch_nope
/api/v1/batches/{batch}/results
/api/v1/batches/batch_nope/results
/api/v1/schedules
/api/v1/schedules?perPage=1&page=1
/api/v1/schedules?page=0
/api/v1/schedules?page=abc
/api/v1/schedules/{schedule}
/api/v1/schedules/sched_nope
/api/v1/timezones|none
/api/v1/timezones?excludeUtc=true|none
/api/v1/queues
/api/v1/queues?perPage=1
/api/v1/queues?page=0
/api/v1/queues/{queue}
/api/v1/queues/narrow?type=custom
/api/v1/queues/work?type=task
/api/v1/queues/nope?type=custom
/api/v1/queues/narrow?type=wrong
/api/v1/queues/{queue}/metrics
/api/v1/concurrency-limits
/api/v1/concurrency-limits/nope
/api/v1/waitpoints/tokens
/api/v1/waitpoints/tokens?page[size]=1
/api/v1/waitpoints/tokens?page[size]=1000
/api/v1/waitpoints/tokens?filter[status]=COMPLETED
/api/v1/waitpoints/tokens?filter[status]=NOPE
/api/v1/waitpoints/tokens?filter[tags]=t1
/api/v1/waitpoints/tokens/{token}
/api/v1/waitpoints/tokens/{doneToken}
/api/v1/waitpoints/tokens/waitpoint_nope
/api/v1/deployments|prodKey
/api/v1/deployments?page[size]=1|prodKey
/api/v1/deployments?page[size]=0|prodKey
/api/v1/deployments?status=NOPE|prodKey
/api/v1/deployments/{deployment}|prodKey
/api/v1/deployments/{openDeployment}|prodKey
/api/v1/deployments/deployment_nope|prodKey
/api/v1/deployments/{deployment}/artifact-url|deployKey
/api/v1/deployments/{deployment}/build-args|deployKey
/api/v1/deployments/{deployment}/build-env-vars|deployKey
/api/v1/deployments/current|prodKey
/api/v1/deployments/current
/api/v1/deployments/latest|prodKey
/api/v1/deployments/latest
/api/v1/deployments/skew-protection-threshold|prodKey
/api/v1/errors
/api/v1/errors?page[size]=1
/api/v1/errors?page[size]=0
/api/v1/errors/error_nope
/api/v1/bulk-actions
/api/v1/bulk-actions/bulk_nope
/api/v1/sessions
/api/v1/sessions?page[size]=0
/api/v1/sessions?filter[status]=NOPE
/api/v1/sessions?page[after]=a&page[before]=b
/api/v1/sessions/session_nope
/api/v1/sessions/nope
/api/v1/sessions/nope/transcript
/api/v1/sessions/nope/snapshot-url
/api/v1/prompts
/api/v1/prompts/nope
/api/v1/prompts/nope/versions
/api/v1/query/schema
/api/v1/query/dashboards
/api/v1/query/dashboards/nope
/api/v1/reports/health
/api/v1/reports/nope
/api/v1/signals/latest
/api/v1/signals/latest?name=go
/api/v1/webhooks/endpoints
/api/v1/webhooks/endpoints/nope
/api/v1/webhooks/deliveries
/api/v1/webhooks/deliveries/nope
/api/v1/packets/some/file.json
/api/v1/orgs|pat
/api/v1/orgs/{org}/projects|pat
/api/v1/orgs/nope/projects|pat
/api/v1/orgs/{org}/members|pat
/api/v1/orgs/{org}/audit-events|pat
/api/v1/projects|pat
/api/v1/projects/{projectRef}|pat
/api/v1/projects/proj_nope|pat
/api/v1/projects/{projectRef}|strangerPat
/api/v1/projects/runtimes|pat
/api/v1/projects/{projectRef}/dev|pat
/api/v1/projects/{projectRef}/prod|pat
/api/v1/projects/{projectRef}/staging|pat
/api/v1/projects/{projectRef}/nope|pat
/api/v1/projects/{projectRef}/environments|pat
/api/v1/projects/{projectRef}/branches|pat
/api/v1/projects/{projectRef}/branches?env=development|pat
/api/v1/projects/{projectRef}/branches?env=nope|pat
/api/v1/projects/{projectRef}/dev-status|pat
/api/v1/projects/{projectRef}/dev/workers/current|pat
/api/v1/projects/{projectRef}/prod/workers/current|pat
/api/v1/projects/{projectRef}/prod/workers/nope|pat
/api/v1/projects/{projectRef}/background-workers/dev/{version}|pat
/api/v1/projects/{projectRef}/background-workers/dev/20200101.1|pat
/api/v1/projects/{projectRef}/dev/runs/{done}/commit|pat
/api/v1/projects/{projectRef}/dev/runs/run_nope/commit|pat
/api/v1/projects/{projectRef}/prod/deploy-settings|pat
/api/v1/projects/{projectRef}/prod/deploy-settings|deployKey
/api/v1/projects/{projectRef}/envvars
/api/v1/projects/{projectRef}/envvars/dev
/api/v1/projects/{projectRef}/envvars/dev|pat
/api/v1/projects/{projectRef}/envvars/nope|pat
/api/v1/projects/{projectRef}/envvars/dev/COLOR|pat
/api/v1/projects/{projectRef}/envvars/dev/NOPE|pat
/api/v1/projects/{projectRef}/build-envvars|deployKey
/api/v1/projects/{projectRef}/monitoring-alerts|pat
/api/v1/projects/{projectRef}/monitoring-alert-capabilities|pat
/api/v1/platform-notifications|pat
/api/v1/platform-notifications?projectRef={projectRef}|pat
/api/v1/locate/run/{done}|pat
/api/v1/locate/nope/x|pat
/api/v1/remote-build-provider-status|none
/healthcheck|none
/engine/v1/dev/config
/realtime/v1/batches/batch_nope
/realtime/v1/runs/run_nope
/realtime/v1/streams/{done}/nope`.trim().split("\n");

const WRITES: Route[] = [
  { method: "POST", path: "/api/v1/tasks/work/trigger", spoil: true, body: { payload: { a: 1 }, options: { queue: { name: "work-q", concurrencyLimit: 3 }, concurrencyKey: "k", idempotencyKey: "i-{salt}", idempotencyKeyTTL: "1h", machine: "micro", maxAttempts: 2, maxDuration: 30, metadata: "{}", metadataType: "application/json", payloadType: "application/json", tags: ["x"], test: false, ttl: "10m", delay: "1h", priority: 1, region: "", concurrency: [], gates: [], debounce: { key: "d-{salt}", delay: "10m", mode: "leading" } } } },
  { method: "POST", path: "/api/v1/tasks/work/trigger", spoil: true, body: { payload: 1, options: { lockToVersion: "{version}", parentRunId: "{executing}", resumeParentOnCompletion: false, delay: "1h" } } },
  { method: "POST", path: "/api/v1/tasks/nope/trigger", body: { payload: {} } },
  { method: "POST", path: "/api/v1/tasks/work/batch", spoil: true, body: { items: [{ payload: { a: 1 }, options: { delay: "1h" } }] } },
  { method: "POST", path: "/api/v1/tasks/batch", spoil: true, body: { items: [{ task: "work", payload: { a: 1 }, options: { delay: "1h" } }] } },
  { method: "POST", path: "/api/v2/tasks/batch", spoil: true, body: { items: [{ task: "work", payload: { a: 1 }, options: { delay: "1h", tags: ["x"], ttl: 60, maxAttempts: 2, priority: 1, machine: "micro" } }], parentRunId: "{executing}", resumeParentOnCompletion: false } },
  { method: "POST", path: "/api/v3/batches", spoil: true, body: { runCount: 1, taskIdentifiers: ["work"], idempotencyKey: "b-{salt}", parentRunId: "{executing}", resumeParentOnCompletion: false } },
  { method: "POST", path: "/api/v1/tasks/windows/buffer", spoil: true, body: { items: [{ payload: { a: 1 }, options: { bufferKey: "b", tags: ["x"], requestId: "r-{salt}", idempotencyKey: "w-{salt}", idempotencyKeyTTL: "1h" } }] } },
  { method: "POST", path: "/api/v1/tasks/work/buffer", body: { items: [{ payload: 1 }] } },
  { method: "PUT", path: "/api/v1/runs/{executing}/metadata", spoil: true, body: { metadata: { step: 2 } } },
  { method: "PUT", path: "/api/v1/runs/{executing}/metadata", spoil: true, body: { operations: [{ type: "set", key: "$.a", value: 1 }, { type: "increment", key: "$.n", value: 2 }, { type: "append", key: "$.l", value: "x" }, { type: "remove", key: "$.l", value: "x" }, { type: "delete", key: "$.a" }] } },
  { method: "PUT", path: "/api/v1/runs/{done}/metadata", body: { metadata: { late: true } } },
  { method: "PUT", path: "/api/v1/runs/run_nope/metadata", body: { metadata: {} } },
  { method: "POST", path: "/api/v1/runs/{executing}/tags", spoil: true, body: { tags: ["new"] } },
  { method: "POST", path: "/api/v1/runs/{executing}/tags", body: { tags: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"] } },
  { method: "POST", path: "/api/v1/runs/run_nope/tags", body: { tags: ["new"] } },
  { method: "POST", path: "/api/v1/runs/{done}/replay", spoil: true, body: { payload: { b: 2 }, tags: ["again"], delay: "1h", ttl: "1h", machine: "micro", maxAttempts: 2, maxDuration: 20, priority: 1, metadata: { m: 1 }, queue: "narrow", concurrencyKey: "z", version: "{version}", idempotencyKey: "r-{salt}" } },
  { method: "POST", path: "/api/v1/runs/{done}/replay" },
  { method: "POST", path: "/api/v1/runs/run_nope/replay" },
  { method: "POST", path: "/api/v1/runs/{delayed}/reschedule", spoil: true, body: { delay: "3h" } },
  { method: "POST", path: "/api/v1/runs/{done}/reschedule", body: { delay: "3h" } },
  { method: "POST", path: "/api/v1/runs/run_nope/reschedule", body: { delay: "3h" } },
  { method: "POST", path: "/api/v2/runs/{done}/cancel" },
  { method: "POST", path: "/api/v2/runs/run_nope/cancel" },
  { method: "POST", path: "/api/v1/idempotencyKeys/done-key/reset", spoil: true, body: { taskIdentifier: "work" } },
  { method: "POST", path: "/api/v1/idempotencyKeys/nope/reset", body: { taskIdentifier: "work" } },
  { method: "POST", path: "/api/v1/schedules", spoil: true, body: { task: "daily", cron: "0 6 * * *", deduplicationKey: "s-{salt}", externalId: "u", timezone: "Europe/London" } },
  { method: "POST", path: "/api/v1/schedules", body: { task: "work", cron: "0 6 * * *", deduplicationKey: "s3" } },
  { method: "POST", path: "/api/v1/schedules", body: { task: "daily", cron: "61 6 * * *", deduplicationKey: "s4" } },
  { method: "POST", path: "/api/v1/schedules", body: { task: "daily", cron: "* * * * * *", deduplicationKey: "s5" } },
  { method: "POST", path: "/api/v1/schedules", body: { task: "daily", cron: "0 9 L * *", deduplicationKey: "s6" } },
  { method: "POST", path: "/api/v1/schedules", body: { task: "daily", cron: "0 9 * * 1L", deduplicationKey: "s7" } },
  { method: "PUT", path: "/api/v1/schedules/{schedule}", spoil: true, body: { task: "daily", cron: "0 7 * * *", externalId: "u2", timezone: "Europe/Paris" } },
  { method: "PUT", path: "/api/v1/schedules/sched_nope", body: { task: "daily", cron: "0 7 * * *" } },
  { method: "POST", path: "/api/v1/schedules/{schedule}/deactivate" },
  { method: "POST", path: "/api/v1/schedules/{schedule}/activate" },
  { method: "POST", path: "/api/v1/schedules/sched_nope/activate" },
  { method: "POST", path: "/api/v1/schedules/sched_nope/deactivate" },
  { method: "POST", path: "/api/v1/queues/{queue}/pause", spoil: true, body: { type: "id", action: "pause" } },
  { method: "POST", path: "/api/v1/queues/narrow/pause", body: { type: "custom", action: "resume" } },
  { method: "POST", path: "/api/v1/queues/nope/pause", body: { type: "custom", action: "resume" } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/override", spoil: true, body: { type: "id", concurrencyLimit: 1 } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/override", spoil: true, body: { type: "id", percent: 50 } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/override", body: { type: "id", percent: 50, concurrencyLimit: 1 } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/override", body: { type: "id", concurrencyLimit: 100001 } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/reset", spoil: true, body: { type: "id" } },
  { method: "POST", path: "/api/v1/queues/{queue}/concurrency/reset", body: { type: "id" } },
  { method: "POST", path: "/api/v1/concurrency-limits/nope/override", spoil: true, body: { total: 2 } },
  { method: "POST", path: "/api/v1/concurrency-limits/nope/pause", spoil: true, body: { action: "pause" } },
  { method: "POST", path: "/api/v1/concurrency-limits/nope/reset", spoil: true, body: {} },
  { method: "POST", path: "/api/v1/waitpoints/tokens", spoil: true, body: { timeout: "10m", idempotencyKey: "t-{salt}", idempotencyKeyTTL: "1h", tags: ["a"] } },
  { method: "POST", path: "/api/v1/waitpoints/tokens/{token}/complete", spoil: true, body: { data: { ok: 1 } } },
  { method: "POST", path: "/api/v1/waitpoints/tokens/waitpoint_nope/complete", body: { data: 1 } },
  { method: "POST", path: "/api/v1/waitpoints/tokens/{token}/callback/nope", as: "none", body: { a: 1 } },
  { method: "POST", path: "/api/v1/errors/error_nope/resolve", spoil: true, body: { resolvedInVersion: "1", resolvedBy: "me" } },
  { method: "POST", path: "/api/v1/errors/error_nope/ignore", spoil: true, body: { duration: 1000, occurrenceRate: 1, totalOccurrences: 3, reason: "x" } },
  { method: "POST", path: "/api/v1/errors/error_nope/unresolve" },
  { method: "POST", path: "/api/v1/bulk-actions", spoil: true, body: { action: "cancel", runIds: ["run_nope"], name: "n" } },
  { method: "POST", path: "/api/v1/bulk-actions", spoil: true, body: { action: "replay", filter: { status: "FAILED", taskIdentifier: "nope", version: "1", from: 1, to: 2, period: "1d", tag: "zz", isTest: true, batch: "b", queue: { type: "task", name: "nope" }, machine: "micro", region: "r" } } },
  { method: "POST", path: "/api/v1/bulk-actions", body: { action: "replay" } },
  { method: "POST", path: "/api/v1/bulk-actions/bulk_nope/abort" },
  { method: "POST", path: "/api/v1/signals", spoil: true, body: { name: "go", payload: { a: 1 }, task: "work" } },
  { method: "POST", path: "/api/v1/signals/clear", spoil: true, body: { name: "go", task: "work" } },
  { method: "POST", path: "/api/v1/sessions", spoil: true, body: { type: "chat", externalId: "e-{salt}", taskIdentifier: "work", triggerConfig: { basePayload: { a: 1 }, machine: "micro", tags: ["x"], maxAttempts: 1, idleTimeoutInSeconds: 60 }, tags: ["s"], metadata: { a: 1 } } },
  { method: "PATCH", path: "/api/v1/sessions/nope", spoil: true, body: { tags: ["a"], metadata: { a: 1 }, externalId: "q" } },
  { method: "POST", path: "/api/v1/sessions/nope/close", spoil: true, body: { reason: "bye" } },
  { method: "POST", path: "/api/v1/sessions/nope/end-and-continue", spoil: true, body: { callingRunId: "{executing}", reason: "x" } },
  { method: "POST", path: "/api/v1/prompts/nope", spoil: true, body: { variables: { a: "1" }, label: "current", version: 1 } },
  { method: "POST", path: "/api/v1/prompts/nope/promote", spoil: true, body: { version: 1 } },
  { method: "POST", path: "/api/v1/prompts/nope/override", spoil: true, body: { textContent: "x", model: "m", commitMessage: "c", source: "api" } },
  { method: "PATCH", path: "/api/v1/prompts/nope/override", spoil: true, body: { textContent: "x" } },
  { method: "DELETE", path: "/api/v1/prompts/nope/override" },
  { method: "POST", path: "/api/v1/prompts/nope/override/reactivate", spoil: true, body: { version: 1 } },
  { method: "POST", path: "/api/v1/query", spoil: true, body: { query: "SELECT count() AS n FROM runs", scope: "environment", period: "1d", format: "json" } },
  { method: "POST", path: "/api/v1/query", body: { query: "SELECT nope FROM runs" } },
  { method: "POST", path: "/api/v1/query", body: { query: "DROP TABLE runs" } },
  { method: "POST", path: "/api/v1/query/dashboards", spoil: true, body: { title: "D" } },
  { method: "PUT", path: "/api/v1/packets/some/file.json" },
  { method: "PUT", path: "/api/v2/packets/some/file.json" },
  { method: "POST", path: "/api/v1/auth/jwt/claims" },
  { method: "POST", path: "/api/v1/auth/jwt", spoil: true, body: { claims: { scopes: ["read:runs"] }, expirationTime: "1h" } },
  { method: "POST", path: "/api/v1/auth/public-tokens", spoil: true, body: { scopes: ["read:runs"], expirationTime: "1h" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/dev/jwt", as: "pat", spoil: true, body: { claims: { scopes: ["read:runs"] }, expirationTime: "1h" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/envvars/dev", as: "pat", spoil: true, body: { name: "V_{salt}", value: "1", isSecret: false, availability: { runs: true, builds: true } } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/envvars/dev", as: "pat", body: { name: "TRIGGER_SECRET_KEY", value: "1" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/envvars/dev", as: "pat", body: { name: "with space", value: "1" } },
  { method: "PUT", path: "/api/v1/projects/{projectRef}/envvars/dev/COLOR", as: "pat", spoil: true, body: { value: "red" } },
  { method: "PUT", path: "/api/v1/projects/{projectRef}/envvars/dev/NOPE", as: "pat", body: { value: "red" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/envvars/dev/import", as: "pat", spoil: true, body: { variables: { A: "1", B: "2" }, override: true, isSecret: false } },
  { method: "DELETE", path: "/api/v1/projects/{projectRef}/envvars/dev/COLOR", as: "pat" },
  { method: "DELETE", path: "/api/v1/projects/{projectRef}/envvars/dev/COLOR", as: "pat" },
  { method: "POST", path: "/api/v1/projects/{projectRef}/branches", as: "pat", spoil: true, body: { env: "development", branch: "feat/{salt}" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/branches/archive", as: "pat", spoil: true, body: { env: "development", branch: "nope" } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/alertChannels", as: "pat", spoil: true, body: { name: "n", alertTypes: ["attempt_failure"], environmentTypes: ["PRODUCTION"], channel: "email", channelData: { email: "a@example.com" } } },
  { method: "PATCH", path: "/api/v1/projects/{projectRef}", as: "pat", spoil: true, body: { name: "Renamed" } },
  { method: "PUT", path: "/api/v1/projects/{projectRef}/default-region", as: "pat", spoil: true, body: { region: "nope" } },
  { method: "POST", path: "/api/v1/orgs", as: "pat", body: { title: "ab" } },
  { method: "POST", path: "/api/v1/orgs/{org}/projects", as: "pat", body: { name: "" } },
  { method: "PATCH", path: "/api/v1/orgs/{org}", as: "pat", spoil: true, body: { title: "Renamed org" } },
  { method: "POST", path: "/api/v1/orgs/{org}/invites", as: "pat", spoil: true, body: { emails: ["x-{salt}@example.com"] } },
  { method: "DELETE", path: "/api/v1/orgs/{org}/members/nope", as: "pat" },
  { method: "DELETE", path: "/api/v1/orgs/{org}/invites/nope", as: "pat" },
  { method: "POST", path: "/api/v1/profile/complete", as: "pat", spoil: true, body: { name: "Someone New" } },
  { method: "POST", path: "/api/v1/authorization-code", as: "none", body: {} },
  { method: "POST", path: "/api/v1/token", as: "none", spoil: true, body: { authorizationCode: "nope", codeVerifier: "x", approvalCode: "y" } },
  { method: "POST", path: "/api/v1/deployments", as: "deployKey", spoil: true, body: { contentHash: "h-{salt}", type: "MANAGED", runtime: "node-24", isLocalBuild: true, triggeredVia: "cli:manual", initialStatus: "BUILDING" } },
  { method: "POST", path: "/api/v1/deployments/{openDeployment}/progress", as: "deployKey", spoil: true, body: { contentHash: "h", runtime: "node" } },
  { method: "POST", path: "/api/v1/deployments/{openDeployment}/fail", as: "deployKey", spoil: true, body: { error: { name: "E", message: "m", stack: "s" } } },
  { method: "POST", path: "/api/v1/deployments/{openDeployment}/cancel", as: "deployKey", body: { reason: "x" } },
  { method: "POST", path: "/api/v1/deployments/{oldVersion}/promote", as: "deployKey", body: {} },
  { method: "POST", path: "/api/v1/deployments/{oldVersion}/promote", as: "deployKey", body: {} },
  { method: "POST", path: "/api/v1/deployments/20200101.1/promote", as: "deployKey", body: {} },
  { method: "PUT", path: "/api/v1/deployments/skew-protection-threshold", as: "deployKey", spoil: true, body: { version: "{oldVersion}" } },
  { method: "DELETE", path: "/api/v1/deployments/skew-protection-threshold", as: "deployKey" },
  { method: "POST", path: "/api/v1/artifacts", as: "deployKey", body: { type: "deployment_context" } },
  { method: "POST", path: "/engine/v1/runs/{executing}/wait/duration", spoil: true, body: { date: "2030-01-01T00:00:00.000Z", idempotencyKey: "wd-{salt}" } },
  { method: "POST", path: "/engine/v1/runs/{executing}/waitpoints/tokens/waitpoint_nope/wait" },
  { method: "POST", path: "/api/v1/runs/{executing}/input-streams/wait", spoil: true, body: { streamId: "s", timeout: "1h", idempotencyKey: "is-{salt}", tags: ["a"], lastSeqNum: 0 } },
  { method: "POST", path: "/engine/v1/dev/dequeue", spoil: true, body: { currentWorker: "", oldWorkers: [] } },
  { method: "POST", path: "/engine/v1/dev/disconnect", spoil: true, body: { runFriendlyIds: [] } },
  { method: "PUT", path: "/realtime/v1/streams/{executing}/self/out" },
  { method: "POST", path: "/realtime/v1/streams/run_nope/input/x", spoil: true, body: { data: 1 } },
  { method: "POST", path: "/webhooks/v1/ingest/nope", as: "none", body: { a: 1 } },
  { method: "POST", path: "/api/v1/projects/{projectRef}/dev/pause", as: "pat" },
  { method: "POST", path: "/api/v1/projects/{projectRef}/prod/pause", as: "pat" },
  { method: "POST", path: "/api/v1/projects/{projectRef}/prod/resume", as: "pat" },
  { method: "DELETE", path: "/api/v1/schedules/{schedule}" },
  { method: "DELETE", path: "/api/v1/schedules/{schedule}" },
  { method: "POST", path: "/api/v2/runs/{delayed}/cancel" },
  { method: "POST", path: "/api/v2/runs/{delayed}/cancel" },
  { method: "POST", path: "/api/v2/runs/{executing}/cancel" },
];

/** What each field is set to in turn, and what is done to the whole body. */
const WRONG: unknown[] = [null, "", "nope", 0, -1, 1.5, true, [], {}, ["a", 1], "x".repeat(3000)];
function* spoiled(body: any, at: (string | number)[] = []): Generator<{ what: string; body: unknown }> {
  const [root, set] = [body, (value: unknown, drop = false) => {
    const copy = structuredClone(root);
    let spot = copy;
    for (const step of at.slice(0, -1)) spot = spot[step];
    if (drop) delete spot[at.at(-1)!];
    else spot[at.at(-1)!] = value;
    return copy;
  }];
  const here = at.reduce((spot: any, step) => spot[step], body);
  if (at.length > 0) {
    if (typeof at.at(-1) === "string") yield { what: `${at.join(".")} missing`, body: set(undefined, true) };
    for (const wrong of WRONG) yield { what: `${at.join(".")} = ${JSON.stringify(wrong).slice(0, 12)}`, body: set(wrong) };
  }
  if (here !== null && typeof here === "object") for (const step of Object.keys(here)) yield* spoiled(body, [...at, Array.isArray(here) ? Number(step) : step]);
}

export function* requests(world: World): Generator<Ask> {
  let n = 0;
  const text = (value: unknown) => fill(JSON.stringify(value).replaceAll("{salt}", String(++n)), world);
  for (const line of READS) {
    const [path = "", as = "key"] = line.split("|");
    yield { name: `GET ${path} as ${as}`, method: "GET", path: fill(path, world), as };
  }
  // Who may call: nobody, a key nobody has, a person where a key is asked for and the other way round, and somebody else's.
  const routes = [...new Map([...READS.map((line) => ({ method: "GET", path: line.split("|")[0]!.split("?")[0]!, as: line.split("|")[1] ?? "key", body: undefined as object | undefined, headers: undefined as Record<string, string> | undefined })), ...WRITES.map((one) => ({ as: "key", ...one }))].map((one) => [`${one.method} ${one.path}`, one])).values()];
  for (const { method, path, as, body } of routes) {
    if (as === "none") continue;
    for (const other of ["none", "garbage", as === "pat" ? "key" : "pat", as === "pat" ? "strangerPat" : "strangerKey", "jwtNone", "jwtRun", "prodKey"]) {
      if (other === as) continue;
      // What another caller may do must not change what the next requests find.
      const isChange = method !== "GET" && ["prodKey", "strangerKey", "strangerPat"].includes(other);
      if (isChange && /\/(pause|resume|orgs|profile|envvars|deployments|branches|alertChannels|promote|default-region)/.test(path)) continue;
      yield { name: `${method} ${path} as ${other}`, method, path: fill(path, world), as: other, ...(body ? { raw: text(body) } : {}) };
    }
  }
  for (const { method, path, as = "key", body, spoil } of WRITES) {
    if (body) {
      yield { name: `${method} ${path}, not JSON`, method, path: fill(path, world), as, raw: "{nope" };
      yield { name: `${method} ${path}, no body`, method, path: fill(path, world), as };
      for (const whole of ["[]", "null", '"text"', "{}"]) yield { name: `${method} ${path}, body ${whole}`, method, path: fill(path, world), as, raw: whole };
      if (spoil) for (const { what, body: wrong } of spoiled(body)) yield { name: `${method} ${path}, ${what}`, method, path: fill(path, world), as, raw: text(wrong) };
      yield { name: `${method} ${path}, with a field of its own`, method, path: fill(path, world), as, raw: text({ ...body, unknownField: 1 }) };
    }
    yield { name: `${method} ${path} ${JSON.stringify(body ?? null).slice(0, 160)}`, method, path: fill(path, world), as, ...(body ? { raw: text(body) } : {}) };
  }
  // Methods a route does not have come last: the original acts on some of them all the same.
  for (const path of new Set(routes.map(({ path }) => path))) {
    const has = routes.filter((one) => one.path === path);
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      if (has.some((one) => one.method === method) || (method === "DELETE" && /^\/api\/v1\/(orgs|projects)\/\{\w+\}$/.test(path)) || (method === "DELETE" && path.includes("envvars"))) continue;
      yield { name: `${method} ${path}, not its method`, method, path: fill(path, world), as: has[0]!.as as Ask["as"], ...(["GET", "OPTIONS"].includes(method) ? {} : { raw: "{}" }), headers: method === "OPTIONS" ? { origin: "https://app.example.com", "access-control-request-method": has[0]!.method } : {} };
    }
  }
}
