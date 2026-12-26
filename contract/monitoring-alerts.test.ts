// Alerts on a number, a state or a question of one's own, asked again and again. The official is set to ask every 5 seconds.
//   ALERTS_TO     an address of this machine that the server may call (it refuses private ones)
import { afterAll, beforeAll, expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { recorded } from "./recorded.ts";
import { supervisor } from "./supervisor.ts";
import { TARGET } from "./target.ts";
import { call, until, type Answer } from "./worker.ts";

type Json = Record<string, any>;
const got: { path: string; signature: string | null; text: string; body: Json }[] = [];
const receiver = Bun.serve({
  port: 0,
  hostname: "0.0.0.0",
  async fetch(request) {
    const text = await request.text();
    got.push({ path: new URL(request.url).pathname, signature: request.headers.get("x-trigger-signature-hmacsha256"), text, body: JSON.parse(text) });
    return new Response("");
  },
});
const it = (name: string, body: () => Promise<void>, ms = 90_000) => test.concurrent(name, body, ms);
const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const ID = expect.stringMatching(/^[\w-]+$/);
const above = (value: number, windowSec = 600) => ({ kind: "threshold", operator: ">", value, windowSec });
const threshold = { mode: "threshold", measure: "n" };

/** A project with a task that failed once, and its alerts. */
async function project() {
  const d = await deployer();
  await d.deploy([{ id: "pay", retry: { maxAttempts: 1 } }, { id: "ship" }, { id: "lone" }]);
  const api = (method: string, path: string, body?: unknown, key = d.pat) => call(method, `/api/v1/projects/${d.projectRef}${path}`, key, body);
  const channel = async (path: string, more: object = {}) => {
    const { body } = await api("POST", "/alertChannels", { name: path, alertTypes: [], channel: "webhook", channelData: { url: `http://${process.env.ALERTS_TO ?? "44.44.44.44"}:${receiver.port}/${d.projectRef}${path}`, secret: "shh" }, environmentTypes: ["PRODUCTION"], ...more });
    return { type: "channel", channelId: await TARGET.channelId(body.id) };
  };
  const main = await channel("/main");
  const ask = (more: Json) => api("POST", "/monitoring-alerts", { environment: "prod", params: {}, behavior: {}, notifiers: [main], ...more });
  // Each has a channel of its own: one takes only a few at once.
  let channels = 0;
  const make = async (more: Json) => {
    const { status, body } = await ask({ notifiers: [await channel(`/${++channels}`)], ...more });
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`);
    return body.alert as Json;
  };
  const question = (query: string, more: Json = {}) => ({ capabilityKey: "custom.query", query, params: { windowSec: 600 }, signal: threshold, condition: above(0), ...more });
  const read = async (id: string) => (await api("GET", `/monitoring-alerts/${id}`)).body as { alert: Json; events: Json[]; environmentType: string };
  const act = (id: string, action: string) => api("POST", `/monitoring-alerts/${id}`, { action });
  const when = (id: string, ready: (alert: Json) => boolean, within = 60_000) => until(() => read(id), ({ alert }) => ready(alert), within);
  const heard = (id: string) => got.filter(({ path, body }) => path.startsWith(`/${d.projectRef}/`) && body.object.alert.id === id);
  const told = (id: string, times = 1) => until(async () => heard(id), (all) => all.length >= times, 30_000);
  return { ...d, api, ask, make, question, read, act, when, heard, told, channel, main };
}
type Project = Awaited<ReturnType<typeof project>>;
async function fail(p: Project, task = "pay", message = "boom") {
  const id = await p.trigger(task);
  const { snapshot } = await supervisor.begin(id);
  await supervisor.end(id, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "Error", message, stackTrace: `Error: ${message}\n    at run (src/tasks.ts:3:9)` } });
  return id;
}
/** An alert without what is new each time. */
const plain = ({ id: _i, organizationId: _o, projectId: _p, environmentId: _e, createdBy: _b, createdAt: _c, updatedAt: _u, params: { environmentId: _n, ...params }, notifiers, ...alert }: Json) => ({ ...alert, params, notifiers: notifiers.length });
const refusal = ({ status, body }: Answer) => ({ status, error: body.error, ...(body.issues && { at: body.issues.map((one: Json) => one.path.join(".")) }) });

const same = recorded("monitoring-alerts");
let p: Project;
beforeAll(async () => {
  p = await project();
  await fail(p);
}, 60_000);
afterAll(() => receiver.stop(true));

it("what can be watched is listed, and one area of it", async () => {
  const { status, body } = await p.api("GET", "/monitoring-alert-capabilities");
  expect(status).toBe(200);
  same("what can be watched", body);
  same("of health", (await p.api("GET", "/monitoring-alert-capabilities?area=health")).body.capabilities.map((one: Json) => one.key));
  expect((await p.api("GET", "/monitoring-alert-capabilities?area=none")).body).toEqual({ capabilities: [] });
});

it("an alert that makes no sense is refused with why", async () => {
  const staging = await p.channel("/staging", { environmentTypes: ["STAGING"] });
  const volume = { capabilityKey: "runs.volume", params: { windowSec: 600 }, condition: above(0) };
  const wrong: Record<string, Json> = {
    "no body": {}, "a name nobody knows": { ...volume, capabilityKey: "runs.none" }, "no channel": { ...volume, notifiers: [] }, "a channel of no project": { ...volume, notifiers: [{ type: "channel", channelId: "nobody" }] },
    "a chat": { ...volume, notifiers: [{ type: "chat", chatId: "c" }] }, "a kind it does not have": { ...volume, condition: { kind: "occurrence" } }, "a scope it does not have": { ...volume, params: { scope: { type: "queue", queue: "q" } } },
    "an environment that is none": { ...volume, environment: "production" }, "a branch of production": { ...volume, branch: "main" }, "a branch that is not there": { ...volume, environment: "preview", branch: "gone" },
    "a question for another": { ...volume, query: "SELECT 1" }, "an end that is past": { ...volume, behavior: { expiresAt: "2020-01-01T00:00:00Z" } }, "too short a silence": { capabilityKey: "runs.created", condition: { kind: "absence", quietWindowSec: 60 } },
    "a setting it does not have": { capabilityKey: "health.flow", condition: { kind: "state", stateKey: "flow", params: { none: 1 } } }, "a setting too small": { capabilityKey: "health.flow", condition: { kind: "state", stateKey: "flow", params: { backlogCount: 0 } } },
    "a part it does not have": { capabilityKey: "health.all", condition: { kind: "state", stateKey: "health", components: ["health.none"] } }, "a signal it does not have": { capabilityKey: "limits.queue", condition: { kind: "state", stateKey: "limit", signals: ["limited"] } },
    "a question without a way": { capabilityKey: "custom.query", query: "SELECT count() AS n FROM runs", condition: above(0) }, "a question that is none": p.question("SELECT FROM"), "a table that is not there": p.question("SELECT count() AS n FROM nothing"),
    "a measure it does not have": p.question("SELECT count() AS n FROM runs", { signal: { mode: "threshold", measure: "m" } }), "new rows of a count": p.question("SELECT count() AS n FROM runs", { signal: { mode: "match" }, condition: { kind: "occurrence" } }),
    "a group of one": { capabilityKey: "alerts.group", condition: { kind: "state", stateKey: "group", memberAlertIds: ["alert_x"] } }, "a group of none that is there": { capabilityKey: "alerts.group", condition: { kind: "state", stateKey: "group", memberAlertIds: ["alert_x", "alert_y"] } },
    "members of no group": { ...volume, members: [{ ...volume, behavior: {}, notifiers: [p.main] }, { ...volume, behavior: {}, notifiers: [p.main] }] },
  };
  const said = await Promise.all(Object.entries(wrong).map(async ([name, body]) => [name, refusal(await p.ask(body))]));
  same("refused", Object.fromEntries(said));
  expect(refusal(await p.ask({ ...volume, notifiers: [staging] }))).toEqual({ status: 422, error: `notifier channel(s) not found on this project: ${staging.channelId}` });
  same("wrong environment of a list", refusal(await p.api("GET", "/monitoring-alerts?environment=none")));
  expect(refusal(await p.api("GET", "/monitoring-alerts/alert_none"))).toEqual({ status: 404, error: "Alert not found" });
  same("wrong action", refusal(await p.act("alert_none", "forget")));
  expect(refusal(await call("GET", "/api/v1/projects/proj_none/monitoring-alerts?environment=prod", p.pat))).toEqual({ status: 404, error: "Project not found" });
  expect((await p.api("GET", "/monitoring-alerts?environment=prod", undefined, p.secretKey)).status).toBe(401);
});

it("a number past its limit is told once, and again once someone resolved it", async () => {
  const made = await p.make({ capabilityKey: "runs.volume", name: "Runs", params: { windowSec: 600 }, condition: above(0) });
  same("number", plain(made));
  // A copy: Bun writes the matchers of toMatchObject into what it is given.
  expect(structuredClone(made)).toMatchObject({ id: expect.stringMatching(/^alert_[a-z0-9]{21}$/), createdAt: TIME, params: { environmentId: made.environmentId } });

  const [first] = await p.told(made.id);
  const { alert, events, environmentType } = await p.read(made.id);
  expect(environmentType).toBe("PRODUCTION");
  expect(structuredClone(alert)).toMatchObject({ attention: "needs_attention", observedCondition: "met", lifecycle: "active", observedConditionChangedAt: TIME, lastEvaluatedAt: TIME, nextEvaluationAt: TIME, evaluatorState: { lastError: null } });
  expect(events).toEqual([{ id: expect.stringMatching(/^aevt_[a-z0-9]{21}$/), alertId: made.id, type: "raised", at: TIME, facts: { unit: "count", value: expect.any(Number), bucketSec: 600, threshold: 0, windowSec: 600, observedAt: TIME }, actorId: null, sourceEventId: null }]);
  expect(first!.body).toEqual({
    id: `alert-event:${events[0]!.id}:channel:${made.notifiers[0].channelId}`, created: events[0]!.at, webhookVersion: "2026-09-17", type: "alert.raised",
    object: { alert: { id: made.id, name: "Runs", capabilityKey: "runs.volume" }, event: { id: events[0]!.id, type: "raised", at: events[0]!.at, facts: events[0]!.facts }, environment: { id: ID }, organization: { id: ID }, project: { id: ID } },
  });
  expect(first!.signature).toBe(new Bun.CryptoHasher("sha256", "shh").update(first!.text).digest("hex"));

  // It is still so when asked again, and nobody hears of it twice.
  await p.when(made.id, ({ lastEvaluatedAt }) => lastEvaluatedAt > alert.lastEvaluatedAt);
  expect(await p.told(made.id)).toHaveLength(1);
  const resolved = await p.act(made.id, "resolve");
  expect(resolved).toMatchObject({ status: 200, body: { alert: { attention: "clear", lifecycle: "active", resolvedAt: TIME, resolvedBy: ID }, event: { type: "resolved", facts: {}, actorId: ID } } });
  await p.told(made.id, 2);
  expect((await p.read(made.id)).events.map(({ type }) => type)).toEqual(["raised", "resolved", "raised"]);

  const stopped = await p.act(made.id, "stop");
  expect(stopped).toMatchObject({ status: 200, body: { alert: { lifecycle: "stopped", attention: "needs_attention", stoppedAt: TIME, stoppedBy: ID }, event: { type: "stopped" } } });
  expect(refusal(await p.act(made.id, "stop"))).toEqual({ status: 409, error: "Alert cannot be stopped from its current state" });
  expect(refusal(await p.act(made.id, "ungroup"))).toEqual({ status: 409, error: "Alert is not a group" });
  const list = async (query: string) => (await p.api("GET", `/monitoring-alerts?environment=prod&${query}`)).body.alerts.filter(({ id }: Json) => id === made.id).map(({ name }: Json) => name);
  expect([await list("lifecycle=stopped"), await list("lifecycle=active"), await list("attention=needs_attention")]).toEqual([["Runs"], [], ["Runs"]]);
});

it("a new error is told with which it is", async () => {
  const made = await p.make({ capabilityKey: "errors.new", params: { scope: { type: "task", taskIdentifier: "ship" } }, condition: { kind: "occurrence" } });
  await fail(p, "ship", "lost at sea");
  const [first] = await p.told(made.id);
  expect(structuredClone(first!.body.object)).toMatchObject({ alert: { name: null, capabilityKey: "errors.new" }, event: { type: "raised", facts: { task_identifier: "ship", error_fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/), group_first_seen: expect.any(String) } } });
  const { alert, events } = await p.read(made.id);
  expect(structuredClone(alert)).toMatchObject({ attention: "needs_attention", observedCondition: "unknown", occurrencesSinceRaise: alert.occurrencesTotal, lastOccurrenceAt: TIME });
  expect(events.map(({ type, sourceEventId }) => [type, typeof sourceEventId])).toEqual([["raised", "string"]]);
});

it("a question of one's own is asked as an alert", async () => {
  const [count, each, rows, silent] = [
    await p.make(p.question("SELECT count() AS n FROM runs", { name: "Many" })),
    await p.make(p.question("SELECT task_identifier, count() AS n FROM runs GROUP BY task_identifier")),
    await p.make(p.question("SELECT run_id, completed_at, task_identifier, status FROM runs WHERE status = 'Failed' AND task_identifier = 'lone'", { signal: { mode: "match" }, condition: { kind: "occurrence" } })),
    await p.make(p.question("SELECT count() AS n FROM runs WHERE task_identifier = 'nobody'", { signal: { mode: "absence", measure: "n" }, condition: { kind: "absence", quietWindowSec: 1800 } })),
  ];
  same("questions", [count, each, rows, silent].map(plain));
  const [told] = await p.told(count.id);
  same("summary", told!.body.object.event.summary.replace(/\d+/g, "N"));
  expect(told!.body.object.event.facts.value).toBeGreaterThan(0);
  const [byTask] = await p.told(each.id);
  same("facts by task", Object.keys(byTask!.body.object.event.facts).toSorted());
  const quiet = await p.when(silent.id, ({ observedCondition }) => observedCondition !== "unknown");
  // It has not been there for as long as the silence it waits for.
  expect(quiet.alert.observedCondition).toBe("not_met");
  await fail(p, "lone");
  const [row] = await p.told(rows.id);
  expect(row!.body.object.event.facts).toMatchObject({ task_identifier: "lone", status: "Failed", batch: { total: 1, overflow: 0, rows: [{ id: expect.stringMatching(/^run_/), time: TIME }] } });
});

it("a query is read before it becomes an alert", async () => {
  const queries = [
    "SELECT count() AS n FROM runs", "SELECT count() FROM runs", "SELECT task_identifier, count() AS n FROM runs GROUP BY task_identifier", "SELECT run_id, status FROM runs", "SELECT run_id, completed_at FROM runs", "SELECT status FROM runs", "SELECT * FROM runs", "SELECT 1",
    "SELECT avg(execution_duration) AS d, count() AS n FROM runs WHERE status = 'Failed'", "SELECT count() AS n FROM metrics", "SELECT count() AS n FROM nothing", "SELECT FROM", "SELECT count() AS n FROM runs LIMIT 1", "SELECT count() AS n FROM runs WHERE triggered_at > now() - INTERVAL 1 DAY",
    "SELECT max(max_queued) AS n FROM concurrency_metrics", "SELECT n FROM (SELECT count() AS n FROM runs)", "SELECT r.run_id FROM runs r JOIN errors e ON r.task_identifier = e.task_identifier", "SELECT count() AS n FROM errors", "SELECT count() AS n FROM runs HAVING n > 1",
  ];
  const said = await Promise.all(queries.map(async (query) => [query, (await p.api("POST", "/monitoring-alerts/analyze-query", { query })).body]));
  same("queries", Object.fromEntries(said));
  same("no query", refusal(await p.api("POST", "/monitoring-alerts/analyze-query", { query: "" })));
});

it("a group speaks for its alerts", async () => {
  const member = (value: number) => ({ capabilityKey: "runs.volume", params: { windowSec: 600 }, condition: above(value), behavior: {}, notifiers: [p.main] });
  const both = await p.make({ capabilityKey: "alerts.group", name: "Both", condition: { kind: "state", stateKey: "group", compositeMode: "any" }, members: [member(0), { ...member(100_000), name: "Never" }] });
  same("group", plain({ ...both, condition: { ...both.condition, memberAlertIds: both.condition.memberAlertIds.length } }));
  const [met, never] = both.condition.memberAlertIds as string[];
  const [told] = await p.told(both.id);
  expect(told!.body.object.event.facts).toEqual({ members: { [met!]: { outcome: "met", name: expect.any(String), capabilityKey: "runs.volume" }, [never!]: { outcome: "not_met", name: "Never", capabilityKey: "runs.volume" } } });
  expect((await p.read(met!)).alert).toMatchObject({ groupId: both.id, attention: "needs_attention" });
  expect(p.heard(met!)).toEqual([]);
  same("in two groups", refusal(await p.ask({ capabilityKey: "alerts.group", condition: { kind: "state", stateKey: "group", memberAlertIds: [met, never] } })));
  expect((await p.act(both.id, "ungroup")).status).toBe(200);
  expect((await p.read(met!)).alert.groupId).toBeNull();
  expect((await p.api("GET", `/monitoring-alerts/${both.id}`)).status).toBe(404);
});

it("the health of a project is one alert, that needs two answers in a row", async () => {
  const sick = await p.make({ capabilityKey: "health.all", condition: { kind: "state", stateKey: "health", components: ["health.execution"], params: { failureRatePct: 1 } } });
  const { alert, events } = await p.when(sick.id, ({ observedCondition }) => observedCondition === "met");
  expect(alert.evaluatorState).toMatchObject({ lastError: null, lastComponents: { execution: { outcome: "met" } } });
  same("state of health", Object.keys(alert.evaluatorState).toSorted());
  same("events of health", events.map(({ type, facts }) => [type, Object.keys(facts).toSorted()]));
});

// Both servers look for these every 5 minutes.
(process.env.SLOW ? it : test.skip)("an alert ends at its time", async () => {
  const made = await p.make({ capabilityKey: "runs.volume", params: { windowSec: 600 }, condition: above(100_000), behavior: { expiresAt: new Date(Date.now() + 4000).toISOString() } });
  expect(made.expiresAt).toEqual(TIME);
  const { alert, events } = await p.when(made.id, ({ lifecycle }) => lifecycle !== "active", 400_000);
  expect([alert.lifecycle, alert.attention, events.map(({ type }) => type)]).toEqual(["expired", "clear", ["expired"]]);
}, 420_000);
