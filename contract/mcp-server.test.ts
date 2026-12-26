// The MCP server that the app itself serves on /mcp, asked as an agent would, by a personal token. The official one writes
// prose and ours JSON, so a test looks for what an agent needs from an answer and not for how it is written. The server is
// off unless MCP_SERVER_ENABLED is true: MCP_URL says where it is on, when that is not the server under test.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { agent, ask, closeAgents, URL_OF_MCP } from "./agent.ts";
import { deployer } from "./deployer.ts";
import { person } from "./person.ts";
import { TARGET } from "./target.ts";
import { call, must, until } from "./worker.ts";

const MARK = `mine-${crypto.randomUUID().slice(0, 13)}`;
afterAll(closeAgents);

let owner: Awaited<ReturnType<typeof deployer>>;
let mine: Client;
const ids = { run: "", failed: "", span: "", batch: "", token: "", schedule: "", deployment: "", session: "", queue: "" };
const inProd = (args: object = {}) => ({ projectRef: owner.projectRef, environment: "prod", ...args });

beforeAll(async () => {
  owner = await deployer();
  const payloadSchema = { type: "object", properties: { [MARK]: { type: "string" } } };
  const deployed = await owner.deploy([{ id: "a", payloadSchema } as never, { id: "s", triggerSource: "schedule" }, { id: "chat", triggerSource: "agent" }]);
  ids.deployment = (await must(call("GET", `/api/v1/deployments/${deployed.id}`, owner.secretKey))).shortCode;
  const trigger = (options: object) => must(call("POST", "/api/v1/tasks/a/trigger", owner.secretKey, { payload: {}, options: { delay: "1h", ...options } }));
  ids.run = (await trigger({ tags: [MARK] })).id;
  ids.failed = (await trigger({})).id;
  await must(call("POST", `/api/v2/runs/${ids.failed}/cancel`, owner.secretKey));
  ids.span = (await must(call("GET", `/api/v1/runs/${ids.run}/trace`, owner.secretKey))).trace.rootSpan.id;
  ids.batch = (await must(call("POST", "/api/v2/tasks/batch", owner.secretKey, { items: [{ task: "a", options: { delay: "1h" } }] }))).id;
  ids.token = (await must(call("POST", "/api/v1/waitpoints/tokens", owner.secretKey, { tags: [MARK] }))).id;
  ids.schedule = (await must(call("POST", "/api/v1/schedules", owner.secretKey, { task: "s", cron: "0 0 1 1 *", deduplicationKey: MARK, externalId: MARK }))).id;
  ids.session = (await must(call("POST", "/api/v1/sessions", owner.secretKey, { type: "chat.agent", externalId: MARK, taskIdentifier: "chat", tags: [MARK], triggerConfig: { basePayload: {} } }))).id;
  ids.queue = (await must(call("GET", "/api/v1/queues", owner.secretKey))).data[0].id;
  mine = await agent(owner.pat);
}, 60_000);

/** Each tool, with what its answer must hold and what it must not. */
const reads = (): [string, object, string[], string[]?][] => [
  ["list_orgs", {}, []],
  ["list_projects", { search: owner.projectRef }, [owner.projectRef]],
  ["list_projects", { search: MARK }, [], [owner.projectRef]],
  ["list_environments", { projectRef: owner.projectRef }, ["dev", "stg", "preview", "prod"]],
  ["list_branches", { projectRef: owner.projectRef, environment: "preview" }, []],
  ["list_runs", inProd(), [ids.run, ids.failed]],
  ["list_runs", inProd({ tag: MARK }), [ids.run], [ids.failed]],
  ["list_runs", inProd({ status: "CANCELED", limit: 5 }), [ids.failed], [ids.run]],
  ["list_runs", inProd({ taskIdentifier: "s" }), [], [ids.run]],
  ["get_run_details", inProd({ runId: ids.run }), [ids.run, MARK]],
  // The run says where it is.
  ["get_run_details", { runId: ids.run }, [ids.run, MARK]],
  ["get_span_details", inProd({ runId: ids.run, spanId: ids.span }), [ids.span]],
  ["get_current_worker", inProd(), ["chat"]],
  ["list_tasks", inProd(), ["chat"]],
  ["get_task_schema", inProd({ taskSlug: "a" }), [MARK]],
  ["list_schedules", inProd(), [ids.schedule, "0 0 1 1 *"]],
  ["get_schedule_details", inProd({ scheduleId: ids.schedule }), [ids.schedule, MARK]],
  ["list_queues", inProd(), ["chat"]],
  ["get_queue_details", inProd({ queueId: ids.queue }), [ids.queue]],
  ["list_errors", inProd({ period: "1d" }), []],
  ["list_batches", inProd(), [ids.batch]],
  ["list_batches", inProd({ statuses: ["ABORTED"] }), [], [ids.batch]],
  ["get_batch_details", inProd({ batchId: ids.batch }), [ids.batch]],
  ["list_deploys", inProd(), [ids.deployment]],
  ["list_deploys", inProd({ status: "FAILED" }), [], [ids.deployment]],
  ["get_deployment_details", inProd({ deploymentId: ids.deployment }), [ids.deployment]],
  ["list_waitpoint_tokens", inProd(), [ids.token]],
  ["list_waitpoint_tokens", inProd({ statuses: ["COMPLETED", "TIMED_OUT"] }), [], [ids.token]],
  ["get_waitpoint_token", inProd({ waitpointId: ids.token }), [ids.token]],
  ["list_sessions", inProd(), [ids.session]],
  ["get_session_details", inProd({ sessionId: ids.session }), [ids.session, MARK]],
  ["list_bulk_actions", inProd(), []],
  ["list_prompts", inProd(), []],
  ["list_webhook_endpoints", inProd(), []],
  ["list_webhook_deliveries", inProd(), []],
  ["list_regions", { projectRef: owner.projectRef }, []],
];

test("an agent reads what its person can see", async () => {
  // The lists of runs come a moment late from the official's copy.
  await until(() => ask(mine, "list_runs", inProd()), ({ text }) => text.includes(ids.run) && text.includes(ids.failed));
  const wrong: string[] = [];
  for (const [name, args, holds, lacks = []] of reads()) {
    const { text, isError } = await ask(mine, name, args);
    const missing = holds.filter((what) => !text.includes(what));
    const extra = lacks.filter((what) => text.includes(what));
    if (isError || missing.length || extra.length) wrong.push(`${name} ${JSON.stringify(args)}: missing ${missing}, extra ${extra}: ${text.slice(0, 300)}`);
  }
  expect(wrong).toEqual([]);
}, 60_000);

test("a stranger's agent reads none of it", async () => {
  const pat = await person(`stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  await must(call("POST", "/api/v1/orgs", pat, { title: "Strangers" }));
  const theirs = await agent(pat);
  const answers = await Promise.all(reads().map(async ([name, args]) => ({ name, args, ...(await ask(theirs, name, args)) })));
  const secrets = [ids.span, ids.deployment, ids.token, ids.schedule, ids.session, ids.batch];
  for (const { name, args, text, isError } of answers) {
    const asked = JSON.stringify(args);
    expect([name, secrets.filter((id) => text.includes(id) && !asked.includes(id))]).toEqual([name, []]);
    if ("projectRef" in args || "runId" in args) expect([name, isError]).toEqual([name, true]);
  }
}, 60_000);

test("an agent is told what to do about a call that cannot be answered", async () => {
  const told = async (name: string, args: object, words: RegExp) => {
    const { text, isError } = await ask(mine, name, args);
    expect([name, isError]).toEqual([name, true]);
    expect(text).toMatch(words);
  };
  await told("list_runs", {}, /Projects you can use: .*proj_/s);
  await told("list_runs", inProd({ branch: "x" }), /branch/i);
  await told("list_runs", { projectRef: owner.projectRef, environment: "nowhere" }, /environment/);
  await told("list_runs", inProd({ limit: 1000 }), /100/);
  await told("get_run_details", { runId: "run_nothing" }, /not found|needs projectRef/i);
  await told("get_batch_details", inProd({ batchId: "batch_nothing" }), /not found/i);
  await told("get_batch_details", inProd(), /batchId/);
}, 30_000);

test("no one reads anything without a personal token", async () => {
  for (const token of ["", "tr_pat_nothing", owner.secretKey]) {
    const res = await fetch(URL_OF_MCP, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_orgs", arguments: {} } }),
    });
    expect((await res.json()).result).toBeUndefined();
    // Ours says so in the answer: the host of MCP triggers has no status of its own for it.
    if (TARGET.name === "official") expect(res.status).toBe(401);
  }
});
