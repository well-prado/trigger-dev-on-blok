// The tools of the MCP server that change what runs are doing or wait for: waits, sessions, webhooks, conversations and many
// runs at once. Each is approved first; mcp-changes.test.ts has what an approval is.
//   TARGET=blok bun account.ts && CHROMIUM=... TARGET=blok bun test mcp-work.test.ts
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { githubVerifierConfig } from "@trigger.dev/core/webhooks";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { agent, approveAndDo, closeAgents, refusedTo } from "./agent.ts";
import { deployer } from "./deployer.ts";
import { closeBrowser, owner as signedIn } from "./page.ts";
import type { Browser } from "./person.ts";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

let w: Awaited<ReturnType<typeof startWorker>>;
let mine: Client;
let me: Browser;
const { pat, url } = account();
const inDev = (args: object = {}) => ({ projectRef: w.projectRef, environment: "dev", ...args });
const done = (name: string, args: object) => approveAndDo(mine, me, name, args);
const refused = (name: string, args: object, why: RegExp) => refusedTo(mine, name, args, why);
const api = (method: string, path: string, body?: unknown) => must(w.call(method, path, body));

const github = { filePath: "src/hooks.ts", source: "github", secretProvisioning: "integrator", verifierArtifact: { kind: "preset", preset: "github", config: githubVerifierConfig() } };
const asks = { ...github.verifierArtifact, getHandshake: { matchParam: "hub.mode", matchValue: "subscribe", tokenParam: "hub.verify_token", challengeParam: "hub.challenge" } };
beforeAll(async () => {
  w = await startWorker([]);
  await w.register([{ id: "a" }, { id: "agent", triggerSource: "agent" }], undefined, {
    webhookEndpoints: [{ ...github, id: "code", exportName: "code" }, { ...github, id: "phone", exportName: "phone", source: "whatsapp", verifierArtifact: asks }],
    webhookSubscribers: [{ endpointId: "code", target: { type: "task", id: "a", taskId: "a" } }],
  });
  [mine, me] = await Promise.all([agent(pat), signedIn()]);
}, 60_000);
afterAll(() => Promise.all([closeAgents(), closeBrowser()]));

test("a token is completed, or timed out", async () => {
  const [one, two] = await Promise.all([0, 1].map(async () => (await api("POST", "/api/v1/waitpoints/tokens", {})).id as string));
  const now = (id: string) => api("GET", `/api/v1/waitpoints/tokens/${id}`);
  await refused("complete_waitpoint_token", inDev({ waitpointId: one, action: "skip" }), /is a token/);
  await refused("complete_waitpoint_token", inDev({ waitpointId: one, action: "complete", output: "{" }), /not valid JSON/);
  await refused("complete_waitpoint_token", inDev({ waitpointId: one, action: "timeout", output: "1" }), /only used with action complete/);
  await done("complete_waitpoint_token", inDev({ waitpointId: one, action: "complete", output: '{"yes":true}' }));
  expect(await now(one!)).toMatchObject({ status: "COMPLETED", output: '{"yes":true}' });
  await refused("complete_waitpoint_token", inDev({ waitpointId: one, action: "complete" }), /already completed/);
  await done("complete_waitpoint_token", inDev({ waitpointId: two, action: "timeout" }));
  expect((await now(two!)).status).toBe("TIMED_OUT");
}, 30_000);

test("a session gets tags, metadata and records, and is closed", async () => {
  const externalId = `chat-${crypto.randomUUID()}`;
  const { id } = await api("POST", "/api/v1/sessions", { type: "chat.agent", externalId, taskIdentifier: "agent", tags: ["a"], metadata: { plan: "free" }, triggerConfig: { basePayload: {} } });
  const now = () => api("GET", `/api/v1/sessions/${id}`);
  const args = inDev({ sessionId: externalId });
  await refused("update_session", args, /[Pp]ass tags, metadata/);
  await refused("update_session", { ...args, tags: ["a"] }, /already has these tags/);
  await done("update_session", { ...args, tags: ["b", "c"] });
  expect(await now()).toMatchObject({ tags: ["b", "c"], metadata: { plan: "free" } });
  await done("update_session", { ...args, metadata: null });
  expect(await now()).toMatchObject({ tags: ["b", "c"], metadata: null });

  await done("write_session_channel", { ...args, channel: "tools", value: { paused: true } });
  await done("write_session_channel", { ...args, channel: "tools", value: "as it is" });
  const { records } = await api("GET", `/realtime/v1/sessions/${externalId}/channels/tools/in/records`);
  expect(records.map((r: any) => r.data)).toEqual([JSON.stringify({ paused: true }), "as it is"]);

  await done("close_session", { ...args, reason: "over" });
  expect(await now()).toMatchObject({ closedReason: "over" });
  await refused("close_session", args, /already closed/);
  await refused("close_session", inDev({ sessionId: "nothing" }), /not found/);
}, 60_000);

test("a webhook endpoint gets its secrets, and is paused", async () => {
  const now = (id = "code") => api("GET", `/api/v1/webhooks/endpoints/${id}`);
  const args = inDev({ endpointId: "code" });
  const { url: address } = await now();
  const { pathname } = new URL(address);
  const send = async (secret: string) => {
    const body = JSON.stringify({ action: "opened" });
    const headers = { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "x-github-event": "push", "x-github-delivery": crypto.randomUUID() };
    const res = await fetch(new URL(pathname, url), { method: "POST", body, headers });
    return { status: res.status, id: res.ok ? ((await res.json()).deliveryId as string) : "" };
  };

  await refused("remove_webhook_secret", args, /has no signing secret/);
  await done("set_webhook_secret", { ...args, secret: "whsec_mine" });
  expect((await send("whsec_mine")).status).toBe(200);
  const made = /whsec_[0-9a-f]{64}/.exec(await done("generate_webhook_secret", { ...args, previousSecretTtlSeconds: 600 }))![0];
  expect([(await send(made)).status, (await send("whsec_mine")).status, (await send("whsec_other")).status]).toEqual([200, 200, 400]);

  // The official shows a delivery a little after it came.
  const settled = async (id: string) => (await until(() => w.call("GET", `/api/v1/webhooks/deliveries/${id}`), ({ body }) => body?.status === "succeeded", 30_000)).body;
  const { id } = await send(made);
  await settled(id);
  const again = (await done("replay_webhook_delivery", inDev({ deliveryId: id }))).match(/whd_[a-z0-9]+/g)!.find((one) => one !== id)!;
  expect((await settled(again)).targets[0].runId).toMatch(/^run_/);

  const { id: waiterId } = await api("POST", "/api/v1/webhooks/endpoints/code/waiters", { match: { "event.number": 7 }, timeout: "1h" });
  await done("cancel_webhook_waiter", { ...args, waiterId });
  await refused("cancel_webhook_waiter", { ...args, waiterId: "waitpoint_none" }, /no longer waiting/);

  await refused("resume_webhook_endpoint", args, /not paused/);
  await done("pause_webhook_endpoint", args);
  expect([(await now()).status, (await send(made)).status]).toEqual(["inactive", 404]);
  await refused("pause_webhook_endpoint", args, /already paused/);
  await done("resume_webhook_endpoint", args);
  expect((await now()).status).toBe("active");
  await done("remove_webhook_secret", args);
  expect(await now()).toMatchObject({ secretSet: false });

  await refused("generate_webhook_verify_token", args, /does not verify its URL/);
  const token = /whvt_[0-9a-f]{48}/.exec(await done("generate_webhook_verify_token", inDev({ endpointId: "phone" })))![0];
  const phone = new URL(new URL((await now("phone")).url).pathname, url);
  phone.search = `?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=c-1`;
  expect(await (await fetch(phone)).text()).toBe("c-1");
}, 90_000);

test("many runs are canceled or run again", async () => {
  const runs = [await w.trigger("a", { tags: ["many"] }, { n: 1 }), await w.trigger("a", { tags: ["many"] }, { n: 2 }), await w.trigger("a", { tags: ["other"] })];
  const list = async (query: string) => (await api("GET", `/api/v1/runs?${query}`)).data as any[];
  await until(() => list("filter[tag]=many"), (found) => found.length === 2, 30_000);
  const ended = (text: string) => {
    const id = /bulk_[a-z0-9]+/.exec(text)![0];
    return until(() => api("GET", `/api/v1/bulk-actions/${id}`), ({ status }) => status === "COMPLETED", 30_000);
  };
  await refused("create_bulk_action", inDev({ action: "cancel" }), /[Pp]ass either runIds or filter/);
  await refused("create_bulk_action", inDev({ action: "cancel", runIds: [runs[0]], region: "x" }), /region argument/);
  await refused("create_bulk_action", inDev({ action: "cancel", filter: { period: "1h", from: "2026-01-01T00:00:00Z" } }), /either period or from\/to/);

  const again = await ended(await done("create_bulk_action", inDev({ action: "replay", filter: { tag: ["many"], status: ["QUEUED"] }, name: "Again" })));
  expect(again).toMatchObject({ name: "Again", type: "REPLAY", counts: { total: 2, success: 2 } });
  expect(await ended(await done("create_bulk_action", inDev({ action: "cancel", runIds: [runs[2]] })))).toMatchObject({ type: "CANCEL", counts: { total: 1, success: 1 } });
  expect((await w.read(runs[2]!)).status).toBe("CANCELED");
  await refused("abort_bulk_action", inDev({ bulkActionId: again.id }), /cannot be aborted/);
  await refused("abort_bulk_action", inDev({ bulkActionId: "bulk_nothing" }), /not found/);
}, 90_000);

test("a run goes on in another environment", async () => {
  const run = await w.trigger("a", { tags: ["kept"] }, { n: 3 });
  const args = inDev({ runId: run, targetEnvironment: "prod" });
  await refused("replay_run_to_environment", args, /isn't in the current version/);
  await refused("replay_run_to_environment", { ...args, targetEnvironment: "dev" }, /already in that environment/);
  await refused("replay_run_to_environment", { ...args, targetEnvironment: "preview" }, /targetBranch|not found/);
  const there = await deployer({ projectRef: w.projectRef, pat });
  const { version } = await there.deploy([{ id: "a" }]);
  await refused("replay_run_to_environment", { ...args, region: "x" }, /region can't be set/);
  await refused("replay_run_to_environment", { ...args, queue: "nothing" }, /was not found/);
  const made = (await done("replay_run_to_environment", { ...args, payload: { n: 4 } })).match(/run_[a-z0-9]+/g)!.find((id) => id !== run)!;
  expect(await must(call("GET", `/api/v3/runs/${made}`, there.secretKey))).toMatchObject({ taskIdentifier: "a", payload: { n: 4 }, tags: ["kept"], version });
}, 60_000);

test("a conversation of the playground is forgotten", async () => {
  const { slug, organization } = (await must(call("GET", "/api/v1/projects", pat))).find((one: any) => one.externalRef === w.projectRef);
  const chatId = crypto.randomUUID();
  const made = await me.open(`/resources/orgs/${organization.slug}/projects/${slug}/env/dev/playground/action`, { method: "POST", body: new URLSearchParams({ intent: "start", agentSlug: "agent", chatId, payload: "{}" }) });
  expect(made.status).toBe(200);
  await done("delete_playground_conversation", inDev({ chatId }));
  await refused("delete_playground_conversation", inDev({ chatId }), /[Nn]o playground conversation/);
}, 30_000);
