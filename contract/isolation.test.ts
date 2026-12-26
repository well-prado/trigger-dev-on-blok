// One organization against another: a stranger with keys of their own asks every route for what belongs to somebody else.
// Each request is first shown to work for its owner, so a refusal is about who asks and not about how.
import { beforeAll, expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { person } from "./person.ts";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const MARK = `mine-${crypto.randomUUID()}`;
type Ask = { method: string; path: string; body?: unknown; as?: "key" | "deploy" | "pat"; type?: string };

let owner: Awaited<ReturnType<typeof deployer>>;
let stranger: Record<"key" | "deploy" | "pat" | "public", string>;
const ids = { run: "", span: "", other: "", batch: "", empty: "", token: "", schedule: "", deployment: "", building: "", version: "", org: "", session: "" };

beforeAll(async () => {
  owner = await deployer();
  const tasks = [{ id: "a" }, { id: "s", triggerSource: "schedule" }, { id: "chat", triggerSource: "agent" }];
  const made = await owner.deploy(tasks);
  await owner.deploy(tasks);
  const trigger = (options: object) => must(call("POST", "/api/v1/tasks/a/trigger", owner.secretKey, { payload: { MARK }, options: { tags: [MARK], delay: "1h", ...options } }));
  ids.deployment = made.id;
  ids.version = made.version;
  ids.building = (await must(owner.initialize())).id;
  [ids.run, ids.other] = (await Promise.all([trigger({}), trigger({})])).map(({ id }) => id) as [string, string];
  await must(call("POST", `/api/v2/runs/${ids.other}/cancel`, owner.secretKey));
  ids.span = (await must(call("GET", `/api/v1/runs/${ids.run}/trace`, owner.secretKey))).trace.rootSpan.id;
  ids.batch = (await must(call("POST", "/api/v2/tasks/batch", owner.secretKey, { items: [{ task: "a", options: { delay: "1h" } }] }))).id;
  ids.empty = (await must(call("POST", "/api/v3/batches", owner.secretKey, { runCount: 1 }))).id;
  ids.token = (await must(call("POST", "/api/v1/waitpoints/tokens", owner.secretKey, { tags: [MARK] }))).id;
  ids.schedule = (await must(call("POST", "/api/v1/schedules", owner.secretKey, { task: "s", cron: "0 0 1 1 *", deduplicationKey: MARK, externalId: MARK }))).id;
  ids.session = (await must(call("POST", "/api/v1/sessions", owner.secretKey, { type: "chat.agent", externalId: MARK, taskIdentifier: "chat", tags: [MARK], triggerConfig: { basePayload: {} } }))).id;
  await must(call("POST", `/realtime/v1/sessions/${ids.session}/in/append`, owner.secretKey, { kind: "message", payload: { MARK } }));
  await must(call("POST", `/api/v1/projects/${owner.projectRef}/envvars/prod`, owner.secretKey, { name: "MARK", value: MARK }));
  ids.org = (await must(call("GET", "/api/v1/orgs", owner.pat)))[0].slug;

  const pat = await person(`stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  const org = await must(call("POST", "/api/v1/orgs", pat, { title: "Strangers" }));
  const { externalRef } = await must(call("POST", `/api/v1/orgs/${org.slug}/projects`, pat, { name: "Elsewhere" }));
  const { apiKey: key } = await must(call("GET", `/api/v1/projects/${externalRef}/prod`, pat));
  const { apiKey: deploy } = await must(call("POST", `/api/v1/projects/${externalRef}/prod/deploy-key`, pat));
  const { token } = await must(call("POST", "/api/v1/auth/public-tokens", key, { scopes: ["admin"] }));
  stranger = { key, deploy, pat, public: token };
}, 30_000);

const reads = (): Ask[] => [
  ...[`/api/v3/runs/${ids.run}`, `/api/v1/runs/${ids.other}/result`, `/api/v2/batches/${ids.batch}`, `/api/v1/batches/${ids.batch}`, `/api/v1/batches/${ids.batch}/results`,
    ...["trace", "events", `spans/${ids.span}`].map((what) => `/api/v1/runs/${ids.run}/${what}`),
    `/api/v1/waitpoints/tokens/${ids.token}`, `/api/v1/schedules/${ids.schedule}`, `/api/v1/deployments/${ids.deployment}`, `/realtime/v1/runs/${ids.run}?offset=-1`,
    `/realtime/v1/batches/${ids.batch}?offset=-1`, `/realtime/v1/streams/${ids.run}/out`,
    `/api/v1/sessions/${ids.session}`, `/realtime/v1/sessions/${ids.session}/in/records`, `/realtime/v1/sessions/${ids.session}/in`,
    `/engine/v1/dev/runs/${ids.run}/snapshots/latest`,
    `/api/v1/projects/${owner.projectRef}/envvars`, `/api/v1/projects/${owner.projectRef}/envvars/prod`, `/api/v1/projects/${owner.projectRef}/envvars/prod/MARK`].map((path) => ({ method: "GET", path })),
  ...[`/api/v1/projects/${owner.projectRef}`, `/api/v1/projects/${owner.projectRef}/prod`, `/api/v1/projects/${owner.projectRef}/environments`, `/api/v1/projects/${owner.projectRef}/runs?filter[env]=prod`,
    `/api/v1/orgs/${ids.org}/projects`].map((path) => ({ method: "GET", path, as: "pat" as const })),
];
const writes = (): Ask[] => [
  { method: "POST", path: `/api/v1/runs/${ids.run}/tags`, body: { tags: ["theirs"] } },
  { method: "PUT", path: `/api/v1/runs/${ids.run}/metadata`, body: { metadata: { theirs: true } } },
  { method: "POST", path: `/api/v1/runs/${ids.run}/reschedule`, body: { delay: "2h" } },
  { method: "POST", path: `/api/v1/runs/${ids.run}/replay`, body: {} },
  { method: "PUT", path: `/realtime/v1/streams/${ids.run}/self/out` },
  { method: "POST", path: `/realtime/v1/streams/${ids.run}/self/out/append`, body: "x", type: "text/plain" },
  { method: "POST", path: `/realtime/v1/streams/${ids.run}/input/in`, body: { data: "x" } },
  { method: "PATCH", path: `/api/v1/sessions/${ids.session}`, body: { tags: ["theirs"] } },
  { method: "PUT", path: `/realtime/v1/sessions/${ids.session}/out` },
  { method: "POST", path: `/realtime/v1/sessions/${ids.session}/in/append`, body: { kind: "message", payload: {} } },
  { method: "POST", path: `/api/v1/sessions/${ids.session}/end-and-continue`, body: { reason: "theirs", callingRunId: ids.run } },
  { method: "POST", path: `/api/v1/sessions/${ids.session}/close`, body: { reason: "theirs" } },
  { method: "POST", path: `/api/v3/batches/${ids.empty}/items`, body: '{"index":0,"task":"a","options":{"delay":"1h"}}\n', type: "application/x-ndjson" },
  { method: "POST", path: `/api/v1/waitpoints/tokens/${ids.token}/complete`, body: { data: "theirs" } },
  { method: "PUT", path: `/api/v1/schedules/${ids.schedule}`, body: { task: "s", cron: "0 0 2 1 *" } },
  { method: "POST", path: `/api/v1/schedules/${ids.schedule}/deactivate` },
  { method: "POST", path: `/api/v1/schedules/${ids.schedule}/activate` },
  { method: "DELETE", path: `/api/v1/schedules/${ids.schedule}` },
  { method: "POST", path: `/api/v1/projects/${owner.projectRef}/envvars/prod`, body: { name: "THEIRS", value: "1" } },
  { method: "POST", path: `/api/v1/projects/${owner.projectRef}/envvars/prod/import`, body: { variables: { THEIRS: "1" }, override: true } },
  { method: "DELETE", path: `/api/v1/projects/${owner.projectRef}/envvars/prod/MARK` },
  { method: "POST", path: `/api/v1/deployments/${ids.building}/progress`, body: { contentHash: "x" }, as: "deploy" },
  { method: "POST", path: `/api/v1/deployments/${ids.building}/fail`, body: { error: { name: "Error", message: "theirs" } }, as: "deploy" },
  { method: "POST", path: `/api/v1/deployments/${ids.version}/promote?allowRollbacks=true`, as: "deploy" },
  { method: "POST", path: `/api/v1/deployments/${ids.building}/cancel`, body: {}, as: "deploy" },
  { method: "POST", path: `/api/v1/projects/${owner.projectRef}/prod/deploy-key`, as: "pat" },
  { method: "POST", path: `/api/v1/projects/${owner.projectRef}/dev-worker-session`, as: "pat" },
  { method: "POST", path: `/api/v1/projects/${owner.projectRef}/alertChannels`, body: { name: "Theirs", alertTypes: ["run_failure"], channel: "email", channelData: { email: "theirs@example.com" } }, as: "pat" },
  { method: "POST", path: `/api/v1/orgs/${ids.org}/projects`, body: { name: "Theirs" }, as: "pat" },
  { method: "POST", path: `/api/v2/runs/${ids.run}/cancel` },
];

async function ask({ method, path, body, type }: Ask, key: string) {
  const res = await fetch(new URL(path, account().url), {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": type ?? "application/json" }), "timeout-seconds": "1" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  // A stream that opened stays open: its first bytes are enough.
  const text = res.headers.get("content-type")?.includes("event-stream") ? "" : await res.text();
  return { status: res.status, text };
}
const state = async () => {
  const [run, token, schedule, vars, building, session, said] = await Promise.all([`/api/v3/runs/${ids.run}`, `/api/v1/waitpoints/tokens/${ids.token}`, `/api/v1/schedules/${ids.schedule}`,
    `/api/v1/projects/${owner.projectRef}/envvars/prod`, `/api/v1/deployments/${ids.building}`,
    `/api/v1/sessions/${ids.session}`, `/realtime/v1/sessions/${ids.session}/in/records`].map((path) => must(call("GET", path, owner.secretKey))));
  return JSON.stringify([run, token, schedule, vars, building, session, said, await must(call("GET", `/api/v2/batches/${ids.empty}`, owner.secretKey)), await must(call("GET", `/api/v1/orgs/${ids.org}/projects`, owner.pat))]);
};

test("a stranger reads and changes nothing, with any key", async () => {
  const before = await state();
  const open: string[] = [];
  await Promise.all([...reads(), ...writes()].flatMap((one) => Object.entries(stranger).map(async ([name, key]) => {
    const { status, text } = await ask(one, key);
    // These two say nothing: the first answers with the id it was asked about, the second with an empty list.
    if (status === 200 && (text === JSON.stringify({ id: ids.building }) || text === "[]")) return;
    if (status < 400 || (status >= 500 && process.env.TARGET === "blok") || text.includes(MARK)) open.push(`${name}: ${one.method} ${one.path} answered ${status} ${text.slice(0, 200)}`);
  })));
  expect(await state()).toBe(before);
  expect(open).toEqual([]);
}, 60_000);

test("a stranger's code does not touch a run that is executing", async () => {
  const w = await startWorker([{ id: "a" }]);
  const id = await w.trigger("a");
  const { snapshot } = await w.begin(id);
  const token = (await must(call("POST", "/api/v1/waitpoints/tokens", w.key, {}))).id;
  const theirs = (await must(call("POST", "/api/v1/waitpoints/tokens", stranger.key, {}))).id;
  const before = [await w.latest(id), await w.read(id)];
  const at = (side: string, rest: string) => `/engine/v1/${side}/runs/${id}/snapshots/${rest}`;
  const done = { completion: { ok: true, id, output: '"theirs"', outputType: "application/json", usage: { durationMs: 1 } } };
  const asks: Ask[] = [
    ...["dev", "worker-actions"].flatMap((side): Ask[] => [
      { method: "GET", path: at(side, "latest") },
      { method: "GET", path: at(side, `since/${snapshot}`) },
      { method: "GET", path: at(side, `${snapshot}/continue`) },
      { method: "POST", path: at(side, `${snapshot}/heartbeat`), body: {} },
      { method: "POST", path: at(side, `${snapshot}/attempts/start`), body: {} },
      { method: "POST", path: at(side, `${snapshot}/attempts/complete`), body: done },
      { method: "POST", path: at(side, `${snapshot}/release`), body: { reason: "x" } },
      { method: "POST", path: at(side, `${snapshot}/restore-outcome`), body: { outcome: "fail", reason: "x" } },
      { method: "POST", path: at(side, `${snapshot}/suspend`), body: { success: false, error: "x" } },
    ]),
    { method: "GET", path: `/api/v1/workload-actions/runs/${id}/snapshots/${snapshot}/suspend` },
    { method: "POST", path: `/engine/v1/runs/${id}/wait/duration`, body: { date: new Date(Date.now() + 60_000) } },
    { method: "POST", path: `/engine/v1/runs/${id}/waitpoints/tokens/${token}/wait`, body: {} },
    { method: "POST", path: `/engine/v1/runs/${id}/waitpoints/tokens/${theirs}/wait`, body: {} },
    { method: "POST", path: `/api/v1/runs/${id}/input-streams/wait`, body: { streamId: "in" } },
  ];
  const open: string[] = [];
  for (const one of asks) {
    for (const [name, key] of Object.entries(stranger)) {
      const { status, text } = await ask(one, key);
      if (status < 400 || (status >= 500 && process.env.TARGET === "blok")) open.push(`${name}: ${one.method} ${one.path} answered ${status} ${text.slice(0, 200)}`);
    }
  }
  await ask({ method: "POST", path: "/engine/v1/dev/disconnect", body: { runFriendlyIds: [id] } }, stranger.key);
  expect([await w.latest(id), await w.read(id)]).toEqual(before);
  expect(open).toEqual([]);
  // Nor may the run wait for a token of somebody else, or it would learn how that one ends.
  expect((await call("POST", `/engine/v1/runs/${id}/waitpoints/tokens/${theirs}/wait`, w.key, {})).status).toBeGreaterThanOrEqual(400);
  expect((await w.done(id, snapshot, "mine")).status).toBe(200);
}, 60_000);

test("no list shows a stranger what is not theirs", async () => {
  const lists = ["/api/v1/runs", `/api/v1/runs?filter[tag]=${MARK}`, "/api/v1/waitpoints/tokens", "/api/v1/schedules", "/api/v1/deployments", "/api/v1/sessions", `/api/v1/sessions?filter[tags]=${MARK}`, `/realtime/v1/runs?tags=${MARK}&offset=-1`, "/api/v1/projects", "/api/v1/orgs"];
  for (const path of lists) {
    for (const key of Object.values(stranger)) {
      const { text } = await ask({ method: "GET", path }, key);
      for (const mine of [MARK, ids.run, ids.token, ids.schedule, ids.deployment, ids.session, owner.projectRef, ids.org]) expect(text).not.toContain(mine);
    }
  }
});

test("naming another's run as a parent or its key as one's own gives nothing", async () => {
  const mine = await must(call("POST", "/api/v1/tasks/a/trigger", stranger.key, { payload: 1, options: { delay: "1h", parentRunId: ids.run, idempotencyKey: MARK } }));
  const theirs = await must(call("POST", "/api/v1/tasks/a/trigger", owner.secretKey, { payload: 1, options: { delay: "1h", idempotencyKey: MARK } }));
  expect(mine.id).not.toBe(theirs.id);
  expect((await must(call("GET", `/api/v3/runs/${mine.id}`, stranger.key))).relatedRuns).toEqual({ children: [] });
  expect((await must(call("GET", `/api/v3/runs/${ids.run}`, owner.secretKey))).relatedRuns).toEqual({ children: [] });
});

test("a deploy key does not lead to the secret key", async () => {
  const path = `/api/v1/projects/${owner.projectRef}/prod`;
  expect((await call("GET", path, owner.key)).body.apiKey).toBe(owner.key);
  expect((await call("GET", path, owner.secretKey)).body.apiKey).toBe(owner.secretKey);
  for (const { path } of reads()) expect((await ask({ method: "GET", path }, owner.key)).text).not.toContain(owner.secretKey);
});

// Last, because it changes what the others look at.
test("the owner may do all of it", async () => {
  await until(() => call("GET", `/api/v3/runs/${ids.run}`, owner.secretKey), ({ status }) => status === 200);
  const closed: string[] = [];
  for (const one of [...reads(), ...writes()]) {
    const { status, text } = await ask(one, one.as === "pat" ? owner.pat : one.as === "deploy" ? owner.key : owner.secretKey);
    // A deployment past that point answers 409.
    if (status >= 400 && status !== 409) closed.push(`${one.method} ${one.path} answered ${status} ${text.slice(0, 200)}`);
  }
  expect(closed).toEqual([]);
}, 60_000);
