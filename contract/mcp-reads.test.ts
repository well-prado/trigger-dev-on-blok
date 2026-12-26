// The tools of the MCP server that read what a run wrote, the logs, the questions, the models, the prompts, the sessions, the
// alerts and the webhooks. The official one writes prose and ours JSON, so a test looks for what an agent needs from an answer.
//   TARGET=blok bun account.ts && TARGET=blok bun test mcp-reads.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { githubVerifierConfig, stripeVerifierConfig } from "@trigger.dev/core/webhooks";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, ask, closeAgents, refusedTo } from "./agent.ts";
import { exporter, hex } from "./exporter.ts";
import { person } from "./person.ts";
import { TARGET, account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const MARK = `mine${hex(6)}`;
const SECRET = `hidden${hex(6)}`;
let mine: Client;
let w: Awaited<ReturnType<typeof startWorker>>;
const ids = { run: "", going: "", failed: "", error: "", batch: "", schedule: "", session: "", closed: "", dashboard: "", channel: "", alert: "", endpoint: "", waiter: "", queue: "" };
const inDev = (args: object = {}) => ({ projectRef: w.projectRef, environment: "dev", ...args });
const read = async (name: string, args: object = {}) => {
  const answer = await ask(mine, name, inDev(args));
  expect({ name, ...answer }).toMatchObject({ isError: false });
  return answer.text;
};
const stream = (method: string, path: string, body?: string) => fetch(new URL(`/realtime/v1/${path}`, TARGET.url), { method, body, headers: { authorization: `Bearer ${w.key}` } });
/** The first thing in an answer that a server gave to go on with. */
const cursorIn = (text: string) => /"(?:cursor|nextCursor|runsCursor|next)":\s*"([^"]+)"/.exec(text)?.[1] ?? /cursor[^"\n]*"([^"\n]+)"/i.exec(text)?.[1] ?? /cursor[: ]+`?([\w+/=:-]+)/i.exec(text)?.[1];

beforeAll(async () => {
  w = await startWorker([]);
  const subscriber = (endpointId: string, id: string, filter: string) => ({ endpointId, target: { type: "task", id, taskId: id, filter } });
  const preset = (name: string, config: object) => ({ source: name, verifierArtifact: { kind: "preset", preset: name, config }, filePath: "src/hooks.ts" });
  await w.register([{ id: "a", retry: { maxAttempts: 1 } }, { id: "b" }, { id: "s", triggerSource: "schedule" }, { id: "talker", triggerSource: "agent" }, { id: "on-paid", triggerSource: "webhook" }] as never, undefined, {
    prompts: [{ id: "greeting", description: "Says hello", filePath: "src/p.ts", exportName: "greeting", content: `Hello {{name}} from ${MARK}!`, model: "gpt-4o" }],
    webhookEndpoints: [{ id: "shop", exportName: "shop", secretProvisioning: "provider", ...preset("stripe", stripeVerifierConfig()) }, { id: "code", exportName: "code", secretProvisioning: "integrator", ...preset("github", githubVerifierConfig()) }],
    webhookSubscribers: [subscriber("shop", "on-paid", "event.type == 'invoice.paid'"), subscriber("code", "on-paid", `header.x-kind == '${SECRET}'`)],
  });

  ids.run = await w.trigger("a", { tags: [MARK] });
  const out = await exporter(w, ids.run);
  const body = hex(8);
  await out.spans({ id: body, parent: out.root, name: "run()", ms: 40 });
  await out.log(body, `A plain ${MARK} log`, 10, { "payload.n": 7, "payload.word": `inside-${MARK}` });
  await out.log(body, "Careful now", 13);
  await stream("PUT", `streams/${ids.run}/self/words`);
  for (const part of ["one", "two", "x".repeat(5_000)]) await stream("POST", `streams/${ids.run}/self/words/append`, part);
  await stream("POST", `streams/${ids.run}/input/told`, JSON.stringify({ data: { answer: MARK } }));
  await w.done(ids.run, out.snapshot, "fine");

  ids.failed = await w.trigger("a", { tags: [`${MARK}-too`] });
  await w.end(ids.failed, (await w.begin(ids.failed)).snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "RangeError", message: `boom ${MARK}`, stackTrace: "RangeError: boom" } });
  ids.going = await w.trigger("b", { delay: "1h" });
  ids.batch = (await must(w.call("POST", "/api/v2/tasks/batch", { items: [{ task: "a", options: { delay: "1h" } }, { task: "b", options: { delay: "1h" } }] }))).id;
  ids.schedule = (await must(w.call("POST", "/api/v1/schedules", { task: "s", cron: "0 0 1 1 *", deduplicationKey: MARK }))).id;
  const session = (externalId: string) => must(w.call("POST", "/api/v1/sessions", { type: "chat.agent", externalId, taskIdentifier: "talker", tags: [externalId], triggerConfig: { basePayload: {} } }));
  ids.session = (await session(MARK)).id;
  ids.closed = (await session(`${MARK}-closed`)).id;
  await must(w.call("POST", `/api/v1/sessions/${ids.closed}/close`, {}));
  await stream("POST", `sessions/${MARK}/out/append`, JSON.stringify({ type: "text-delta", id: "1", delta: `said ${MARK}` }));
  ids.dashboard = (await must(w.call("POST", "/api/v1/query/dashboards", { title: MARK, widgets: [{ title: "Count", query: "SELECT count() AS amount FROM runs", display: { type: "bignumber", column: "amount", aggregation: "sum" } }] }))).id;
  const { pat } = account();
  ids.channel = (await must(call("POST", `/api/v1/projects/${w.projectRef}/alertChannels`, pat, { name: "main", alertTypes: [], environmentTypes: ["PRODUCTION"], channel: "webhook", channelData: { url: `https://hooks.example.com/${SECRET}` } }))).id;
  const channelId = await TARGET.channelId(ids.channel);
  const alert = { environment: "prod", capabilityKey: "runs.volume", params: { windowSec: 600 }, behavior: {}, name: MARK, notifiers: [{ type: "channel", channelId }], condition: { kind: "threshold", operator: ">", value: 90_000, windowSec: 600 } };
  ids.alert = (await must(call("POST", `/api/v1/projects/${w.projectRef}/monitoring-alerts`, pat, alert))).alert.id;
  ids.endpoint = (await must(w.call("GET", "/api/v1/webhooks/endpoints"))).data.find((one: { declaredId: string }) => one.declaredId === "code").id;
  ids.waiter = (await must(w.call("POST", "/api/v1/webhooks/endpoints/code/waiters", { match: { "event.number": 7, "header.x-github-event": SECRET }, timeout: "1h" }))).id;
  ids.queue = (await must(w.call("GET", "/api/v1/queues"))).data.find((one: { name: string }) => one.name === "a").id;
  mine = await agent(pat);
  await until(() => ask(mine, "list_errors", inDev({ period: "1d" })), ({ text }) => text.includes("error_"), 40_000);
  ids.error = /error_\w+/.exec(await read("list_errors", { period: "1d" }))![0];
}, 90_000);
afterAll(closeAgents);

test("an agent waits for a run", async () => {
  expect(await read("wait_for_run_to_complete", { runId: ids.run })).toContain(ids.run);
  const started = Date.now();
  expect(await read("wait_for_run_to_complete", { runId: ids.going, timeoutInSeconds: 1 })).toMatch(/DELAYED/i);
  expect(Date.now() - started).toBeWithin(900, 6_000);

  const run = await w.trigger("b");
  const waiting = read("wait_for_run_to_complete", { runId: run, timeoutInSeconds: 20 });
  await w.done(run, (await w.begin(run)).snapshot, "later");
  expect(await waiting).toMatch(/COMPLETED/i);
  await refusedTo(mine, "wait_for_run_to_complete", inDev({ runId: "run_nothing" }), /not found/i);
}, 60_000);

test("an agent reads what a run streamed, and what was sent to it", async () => {
  expect(await read("read_run_stream", { runId: ids.run })).toContain("words");
  const first = await read("read_run_stream", { runId: ids.run, key: "words", maxRecords: 1 });
  expect(first).toContain("one");
  expect(first).not.toContain("two");
  const rest = await read("read_run_stream", { runId: ids.run, key: "words", afterEventId: 0 });
  expect(rest).toContain("two");
  expect(rest).not.toContain("x".repeat(4_001));
  expect(await read("read_run_stream", { runId: ids.run, key: "told", direction: "input" })).toContain(MARK);
  await refusedTo(mine, "read_run_stream", inDev({ runId: ids.run, direction: "input" }), /key/);
  await refusedTo(mine, "read_run_stream", inDev({ runId: ids.run, key: "$trigger.input:told" }), /reserved/);
});

// The official one keeps no logs to search without its ClickHouse event store, which this deploy of it does not use.
test.skipIf(TARGET.name === "official")("an agent searches the logs and reads one in full", async () => {
  const text = await until(() => read("search_logs", { search: `A plain ${MARK}`, period: "1h" }), (said) => said.includes("A plain"), 40_000);
  expect(text).not.toContain("Careful now");
  expect(await read("search_logs", { levels: ["WARN"], from: new Date(Date.now() - 3_600_000).toISOString() })).toContain("Careful now");
  expect(await read("search_logs", { levels: ["ERROR"], runId: ids.run })).not.toContain("Careful now");
  expect(await read("search_logs", { tasks: ["b"] })).not.toContain("Careful now");
  const id = /[0-9a-f]{32}::[^"`\n]+?\.\d{9}/.exec(text)![0];
  expect(await read("get_log", { logId: id })).toContain(`inside-${MARK}`);
  await refusedTo(mine, "get_log", inDev({ logId: "a::b::c::d" }), /not found|not valid|invalid/i);
}, 60_000);

test("an agent gets the log of a run by a link that works once", async () => {
  const link = /https?:\/\/[^\s"<>)]+/.exec(await read("get_run_log_download", { runId: ids.run, format: "jsonl" }))![0];
  const at = new URL(new URL(link).pathname + new URL(link).search, process.env.MCP_URL ?? TARGET.url);
  const file = await fetch(at);
  expect(file.status).toBe(200);
  const lines = (await file.text()).trim().split("\n").map((line) => JSON.parse(line));
  expect(lines.some((line) => JSON.stringify(line).includes(`A plain ${MARK} log`))).toBe(true);
  expect((await fetch(at)).status).toBeOneOf([401, 403, 404, 410]);
  at.pathname = at.pathname.replace(ids.run, ids.failed);
  expect((await fetch(at)).status).toBeOneOf([401, 403, 404]);
}, 30_000);

test("an agent asks questions of the data", async () => {
  expect(await read("get_query_schema", { table: "runs" })).toContain("task_identifier");
  await refusedTo(mine, "get_query_schema", inDev({ table: "people" }), /llm_metrics/);
  const query = "SELECT run_id, task_identifier FROM runs WHERE status = 'Failed'";
  expect(await until(() => read("query", { query, period: "1h" }), (said) => said.includes(ids.failed), 40_000)).not.toContain(ids.run);
  await refusedTo(mine, "query", inDev({ query: "SELECT nothing FROM nowhere" }), /nowhere/);

  const boards = await read("list_dashboards");
  for (const known of ["overview", "llm", ids.dashboard, MARK]) expect(boards).toContain(known);
  const board = await read("get_dashboard", { dashboardId: ids.dashboard });
  for (const known of [MARK, "Count", "SELECT count()"]) expect(board).toContain(known);
  const { widgets } = (await must(w.call("GET", `/api/v1/query/dashboards/${ids.dashboard}`)));
  expect(await read("run_dashboard_query", { dashboardKey: ids.dashboard, widgetId: widgets[0].id })).toContain("amount");
  await refusedTo(mine, "run_dashboard_query", inDev({ dashboardKey: ids.dashboard, widgetId: "nothing" }), /not found/i);
  await read("list_query_history");
}, 90_000);

test("an agent reads about models and prompts", async () => {
  const models = await read("list_models", { provider: "openai", search: "GPT-4o", limit: 5 });
  expect(models).toContain("gpt-4o");
  expect(models).not.toContain("claude-");
  expect(await read("get_model", { modelId: /llm_model_\w+/.exec(models)![0] })).toContain("gpt-4o");
  await refusedTo(mine, "get_model", inDev({ modelId: "llm_model_nothing" }), /not found/i);
  await read("get_model_usage", { period: "1d" });

  expect(await read("get_prompt", { slug: "greeting" })).toContain(`Hello {{name}} from ${MARK}!`);
  expect(await read("get_prompt", { slug: "greeting", version: 1, variables: { name: "Ana" } })).toContain(`Hello Ana from ${MARK}!`);
  expect((await ask(mine, "get_prompt", inDev({ slug: "greeting", version: 9 }))).text).toMatch(/does not exist|no version/i);
  await read("list_prompt_generations", { slug: "greeting", versions: [1], period: "7d", limit: 5 });
});

test("an agent reads the agents and the sessions", async () => {
  const agents = await read("list_agents");
  expect(agents).toContain("talker");
  expect(agents).not.toContain("on-paid");
  expect(await read("get_agent_details", { agentSlug: "talker", period: "1d" })).toContain("talker");
  await refusedTo(mine, "get_agent_details", inDev({ agentSlug: "nobody" }), /not found/i);
  await read("list_playground_conversations", { agentSlug: "talker" });

  const lists = async (args: object) => (await read("list_sessions", args)).includes(ids.closed);
  await until(() => read("list_sessions"), (text) => text.includes(ids.session) && text.includes(ids.closed), 30_000);
  await until(() => lists({ statuses: ["CLOSED"] }), Boolean, 30_000);
  expect(await lists({ statuses: ["ACTIVE"] })).toBe(false);
  expect(await lists({ tags: [`${MARK}-closed`], types: ["chat.agent"], taskIdentifiers: ["talker"] })).toBe(true);
  expect(await lists({ taskIdentifiers: ["nobody"] })).toBe(false);

  const said = await read("read_session_channel", { sessionId: MARK });
  expect(said).toContain(`said ${MARK}`);
  expect(await read("read_session_channel", { sessionId: ids.session, afterEventId: "0", timeoutInSeconds: 1 })).not.toContain(`said ${MARK}`);
  await refusedTo(mine, "read_session_channel", inDev({ sessionId: ids.session, io: "in" }), /secret key/);
  expect(await read("read_session_channel", { sessionId: ids.session, channel: "side", io: "in", timeoutInSeconds: 1 })).not.toContain(`said ${MARK}`);
  await refusedTo(mine, "read_session_transcript", inDev({ sessionId: "nobody" }), /not found/i);
  await read("read_session_transcript", { sessionId: ids.session });
}, 90_000);

test("an agent reads about alerts, without what is secret in them", async () => {
  // No channel takes the alerts of a development environment.
  expect((await ask(mine, "list_alert_capabilities", { projectRef: w.projectRef, area: "runs" })).text).toContain("runs.volume");
  const channels = await read("list_alert_channels", { environment: "prod" });
  for (const known of ["main", "hooks.example.com"]) expect(channels).toContain(known);
  expect(channels).not.toContain(SECRET);
  expect(await read("list_alerts", { lifecycle: "active", attention: "clear", environment: "prod" })).toContain(ids.alert);
  expect(await read("list_alerts", { lifecycle: "stopped", environment: "prod" })).not.toContain(ids.alert);
  const alert = await read("get_alert_details", { alertId: ids.alert, environment: "prod" });
  for (const known of [MARK, "runs.volume"]) expect(alert).toContain(known);
  await refusedTo(mine, "get_alert_details", inDev({ alertId: "nothing" }), /not found/i);
});

test("an agent reads about webhooks, without what a header is compared with", async () => {
  const found = await read("search_webhook_endpoints", { sources: ["github"], subscribers: ["on-paid"] });
  expect(found).toContain(ids.endpoint);
  expect(await read("search_webhook_endpoints", { statuses: ["disabled"] })).not.toContain(ids.endpoint);
  expect(await read("search_webhook_endpoints", { search: "sho" })).not.toContain(ids.endpoint);
  const task = await read("get_task_webhook", { taskId: "on-paid" });
  for (const known of ["shop", "invoice.paid", "x-kind"]) expect(task).toContain(known);
  await refusedTo(mine, "get_task_webhook", inDev({ taskId: "nothing" }), /not found/i);
  const waiters = await read("list_webhook_waiters", { endpointId: "code" });
  for (const known of [ids.waiter, "event.number", "7", "x-github-event"]) expect(waiters).toContain(known);
  for (const text of [task, waiters]) expect(text).not.toContain(SECRET);
});

test("an agent reads how an environment does", async () => {
  expect(await read("get_report", { key: "health", period: "1h" })).toMatch(/flow/i);
  expect(await read("get_environment_concurrency")).toMatch(/burst/i);
  expect(await read("get_limits")).toMatch(/project/i);
  expect(await read("list_run_tags")).toContain(MARK);
  const one = await read("list_run_tags", { name: `${MARK}-T`, limit: 1 });
  expect(one).toContain(`${MARK}-too`);
}, 30_000);

test("the lists take the filters of the original", async () => {
  expect(await read("list_schedules", { search: MARK, tasks: ["s"], type: "imperative" })).toContain(ids.schedule);
  expect(await read("list_schedules", { type: "declarative" })).not.toContain(ids.schedule);
  expect(await read("list_queues", { query: "on-pa", sort: "name", includeArchived: true, period: "1h" })).toContain("on-paid");
  expect(await read("list_queues", { query: "on-pa" })).not.toContain("talker");
  expect(await read("get_queue_details", { queueId: ids.queue, period: "1h" })).toContain(ids.queue);
  expect(await read("list_tasks", { page: 1 })).toContain("on-paid");
  const error = await read("get_error_details", { errorId: ids.error, taskIdentifier: "a", period: "1d", runsLimit: 5 });
  expect(error).toContain(ids.failed);
  expect(await read("get_error_details", { errorId: ids.error, versions: ["20200101.1"] })).not.toContain(ids.failed);
  expect(await read("list_batches", { limit: 1 })).toContain(ids.batch);
  const page = await read("get_batch_details", { batchId: ids.batch, limit: 1 });
  expect(page.match(/run_\w+/g)!.length).toBeGreaterThan(0);
  expect(cursorIn(page)).toBe("1");
  await read("get_batch_details", { batchId: ids.batch, cursor: "1" });
  await read("list_branches", { search: "x", showArchived: true, page: 1 });
  expect((await ask(mine, "list_preview_branches", { projectRef: w.projectRef })).isError).toBe(false);
}, 60_000);

test("a stranger's agent reads none of it", async () => {
  const pat = await person(`stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  await must(call("POST", "/api/v1/orgs", pat, { title: "Strangers" }));
  const theirs = await agent(pat);
  const calls: [string, object][] = [
    ["wait_for_run_to_complete", { runId: ids.run }], ["read_run_stream", { runId: ids.run }], ["get_run_log_download", { runId: ids.run }], ["search_logs", {}], ["list_run_tags", {}], ["query", { query: "SELECT run_id FROM runs" }], ["list_dashboards", {}],
    ["get_dashboard", { dashboardId: ids.dashboard }], ["list_query_history", {}], ["get_prompt", { slug: "greeting" }], ["list_agents", {}], ["read_session_channel", { sessionId: ids.session }], ["read_session_transcript", { sessionId: ids.session }],
    ["list_alerts", {}], ["list_alert_channels", {}], ["search_webhook_endpoints", {}], ["list_webhook_waiters", { endpointId: ids.endpoint }], ["get_limits", {}], ["get_report", { key: "health" }], ["list_preview_branches", {}],
  ];
  for (const [name, args] of calls) {
    const { text, isError } = await ask(theirs, name, name === "list_preview_branches" ? { projectRef: w.projectRef } : inDev(args));
    expect({ name, isError, tells: text.includes(MARK) }).toEqual({ name, isError: true, tells: false });
  }
}, 60_000);
