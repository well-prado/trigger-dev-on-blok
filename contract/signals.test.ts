// Signals: a small message to every run of an environment, and how agents learn of skew protection thresholds by one.
import { expect, test } from "bun:test";
import { apiClientManager, SKEW_PROTECTION_THRESHOLD_SIGNAL, skewProtectionThresholdForTask, type Signal } from "@trigger.dev/core/v3";
import { StandardSignalsManager } from "@trigger.dev/core/v3/workers";
import { unstable_signals as signals } from "@trigger.dev/sdk";
import { deployer } from "./deployer.ts";
import { TARGET } from "./target.ts";
import { call, must, newProject, until } from "./worker.ts";

const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 40_000);

/** An environment of its own, and the SDK as it works there. */
async function environment() {
  const { projectRef, pat } = await newProject("Signals");
  const { apiKey: key } = await must(call("GET", `/api/v1/projects/${projectRef}/dev`, pat));
  const inside = <T>(work: () => Promise<T>) => apiClientManager.runWithConfig({ baseURL: TARGET.url, accessToken: key }, work);
  const send = (name: string, payload?: unknown, options?: { task?: string }) => inside(() => signals.send(name, payload, options));
  const latest = (name: string, options?: { task?: string }) => inside(() => signals.latest(name, options));
  const clear = (name: string, options?: { task?: string }) => inside(() => signals.clear(name, options));
  const api = (method: string, path: string, body?: unknown) => call(method, path, key, body);
  return { key, inside, send, latest, clear, api };
}

/** What a run of `task` hears, through the part of the SDK that listens in it. */
function listen(key: string, name: string, task = "any") {
  const heard: Signal[] = [];
  const client = apiClientManager.runWithConfig({ baseURL: TARGET.url, accessToken: key }, () => apiClientManager.clientOrThrow());
  const manager = new StandardSignalsManager(client, TARGET.url, () => task, true);
  manager.on(name, (signal) => void heard.push(signal));
  return { heard, stop: () => manager.reset(), hears: (many: number) => until(async () => heard, (all) => all.length >= many) };
}

it("the latest signal of a name is kept, one for all and one for each task", async () => {
  const e = await environment();
  expect(await e.latest("mode")).toBeUndefined();
  const first = await e.send("mode", { b: 1, a: [2, null, "é\u0000"] });
  expect(await e.latest("mode")).toEqual({ name: "mode", payload: { b: 1, a: [2, null, "é\u0000"] }, sentAt: expect.any(Date), seq: first.seq });
  const second = await e.send("mode", "slow", { task: "t" });
  expect(second.seq).toBeGreaterThan(first.seq);
  expect((await e.latest("mode"))!.seq).toBe(first.seq);
  expect(await e.latest("mode", { task: "t" })).toMatchObject({ payload: "slow", task: "t", seq: second.seq });
  expect(await e.latest("mode", { task: "other" })).toBeUndefined();
  const ask = async (query: string) => (await e.api("GET", `/api/v1/signals/latest?name=mode&${query}`)).body.signal?.seq;
  expect(await ask("task=other&includeUntasked=true")).toBe(first.seq);
  expect(await ask("task=t&includeUntasked=true")).toBe(second.seq);
  const third = await e.send("mode");
  expect(await e.latest("mode")).toMatchObject({ payload: null, seq: third.seq });
  expect(await ask("task=t&includeUntasked=true")).toBe(third.seq);

  expect(await e.clear("mode", { task: "other" })).toEqual({ cleared: false });
  expect(await e.clear("mode")).toEqual({ cleared: true });
  expect(await e.latest("mode")).toBeUndefined();
  expect(await ask("task=t&includeUntasked=true")).toBe(second.seq);
});

it("a run hears the latest first and then each new one, and only what is for its task", async () => {
  const e = await environment();
  await e.send("mode", 0);
  await e.send("other", 0);
  const [mine, theirs] = [listen(e.key, "mode", "mine"), listen(e.key, "mode", "theirs")];
  await Promise.all([mine.hears(1), theirs.hears(1)]);
  for (const n of [1, 2, 3]) await e.send("mode", n);
  await e.send("mode", 4, { task: "mine" });
  await e.send("other", 1);
  await e.send("mode", 5);
  await Promise.all([mine.hears(6), theirs.hears(5)]);
  expect(mine.heard.map(({ payload }) => payload)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(theirs.heard.map(({ payload }) => payload)).toEqual([0, 1, 2, 3, 5]);
  mine.stop();
  theirs.stop();
  // One that listens before anything was sent hears the first.
  const early = listen((await environment()).key, "x");
  const late = listen(e.key, "mode", "mine");
  await late.hears(2);
  expect(late.heard.map(({ payload }) => payload)).toEqual([4, 5]);
  expect(early.heard).toEqual([]);
  late.stop();
  early.stop();
});

it("a listener with nothing to hear yet gets the first signal", async () => {
  const e = await environment();
  const early = listen(e.key, "go");
  await Bun.sleep(1_500);
  await e.send("go", "now");
  await early.hears(1);
  expect(early.heard).toMatchObject([{ name: "go", payload: "now" }]);
  early.stop();
});

it("a listener that was away goes on from the last record it got", async () => {
  const e = await environment();
  const { seq } = await e.send("a", 1);
  await e.send("a", 2);
  await e.send("a", 3);
  const read = async (headers: Record<string, string> = {}) => {
    const res = await fetch(new URL("/realtime/v1/signals", TARGET.url), { headers: { authorization: `Bearer ${e.key}`, "timeout-seconds": "1", ...headers } });
    const text = await res.text();
    if (!res.ok) return { status: res.status, text };
    expect(res.headers.get("x-stream-version")).toBe("v2");
    const records = text.split("\n\n").filter((event) => event.includes("event: batch")).flatMap((event) => JSON.parse(event.match(/^data: (.*)$/m)![1]!).records);
    return records.filter(({ headers }: any) => !headers).map(({ body }: any) => JSON.parse(JSON.parse(body).data).latest.map((entry: any) => entry.payload));
  };
  expect(await read()).toEqual([[3]]);
  expect(await read({ "last-event-id": `${seq},1,99` })).toEqual([[2], [3]]);
  for (const strange of ["-1", "5000", "x"]) expect(await read({ "last-event-id": strange })).toEqual([[3]]);
  for (const wrong of ["0", "601", "x"]) expect(await read({ "timeout-seconds": wrong })).toEqual({ status: 400, text: "Timeout seconds must be an integer from 1 to 600" });
});

it("what cannot be a signal is refused, and an environment holds 32", async () => {
  const e = await environment();
  const send = (body: object) => e.api("POST", "/api/v1/signals", body);
  const refused = (error: unknown, status = 400) => ({ status, body: { error } });
  const NAME = `isn't a signal name: use 1 to 128 letters, digits, ".", "_", "-" or ":", starting with a letter or digit.`;
  for (const name of ["", "a b", "-a", "a".repeat(129), "é"]) expect(await send({ name })).toEqual(refused(`"${name}" ${NAME}`));
  expect(await send({ name: "trigger.mine" })).toEqual(refused('Signal names starting with "trigger." are reserved.'));
  expect(await e.api("POST", "/api/v1/signals/clear", { name: "trigger.mine" })).toEqual(refused('Signal names starting with "trigger." are reserved.'));
  expect(await e.api("GET", "/api/v1/signals/latest?name=trigger.mine")).toEqual({ status: 200, body: { signal: null } });
  for (const task of ["", "t".repeat(257)]) expect(await send({ name: "a", task })).toEqual(refused("A task id is 1 to 256 characters."));
  expect((await send({ name: "a", payload: "é".repeat(511) })).status).toBe(200);
  expect(await send({ name: "a", payload: "é".repeat(512) })).toEqual(refused("A signal payload is at most 1024 bytes as JSON (got 1026)."));
  for (const wrong of [{}, { name: 1 }, { name: "a", task: 1 }]) expect((await send(wrong)).status).toBe(400);
  for (const query of ["", "?name=a&includeUntasked=yes"]) expect((await e.api("GET", `/api/v1/signals/latest${query}`)).status).toBe(400);

  await Promise.all(Array.from({ length: 31 }, (_, n) => until(() => send({ name: `n${n}`, payload: n }), ({ status }) => status === 200)));
  expect(await send({ name: "one-more" })).toEqual(refused("An environment holds the latest signal of at most 32 names (each name and task pair counts once). Clear one with unstable_signals.clear(name) first.", 409));
  expect((await send({ name: "n5", payload: "again" })).status).toBe(200);
  expect((await e.api("POST", "/api/v1/signals/clear", { name: "n6" })).body).toEqual({ cleared: true, seq: expect.any(Number) });
  expect((await send({ name: "one-more" })).status).toBe(200);
  // Sent at once, none was lost.
  for (const n of [0, 15, 30]) expect(await e.latest(`n${n}`)).toMatchObject({ payload: n });
});

it("a token for browsers does not open them, nor does a key of another environment", async () => {
  const e = await environment();
  await e.send("a", "ours");
  const { token } = (await e.api("POST", "/api/v1/auth/public-tokens", { scopes: ["admin"] })).body;
  for (const [method, path] of [["POST", "/api/v1/signals"], ["POST", "/api/v1/signals/clear"], ["GET", "/api/v1/signals/latest?name=a"], ["GET", "/realtime/v1/signals"]] as const) {
    expect((await call(method, path, token, method === "POST" ? { name: "a" } : undefined)).status).toBe(401);
  }
  const other = await environment();
  expect(await other.latest("a")).toBeUndefined();
  expect(await other.clear("a")).toEqual({ cleared: false });
  expect(await e.latest("a")).toMatchObject({ payload: "ours" });
});

it("too many in a minute are refused", async () => {
  const e = await environment();
  const all = await Promise.all(Array.from({ length: 130 }, () => e.api("POST", "/api/v1/signals/clear", { name: "none" })));
  const late = all.filter(({ status }) => status === 429);
  expect(late.length).toBe(10);
  expect(late[0]!.body).toEqual({ error: "Too many signal sends in this environment. Signals are for changes of state." });
  expect(await e.latest("none")).toBeUndefined();
});

/** An agent whose SDK can go on with a reply another run began, or cannot. */
const agent = (id: string, turnHandover: boolean) => ({ id, triggerSource: "agent", agentConfig: { type: "ai-sdk-chat", versionSkew: "follow-mid-turn", turnHandover } });

it("agents are told of the skew protection thresholds, and which of them can move in the middle of a reply", async () => {
  const d = await deployer();
  const tasks = [agent("new", true), agent("newer", true), agent("old", false), { id: "plain" }];
  const said = async () => (await d.call("GET", `/api/v1/signals/latest?name=${SKEW_PROTECTION_THRESHOLD_SIGNAL}`, undefined, d.secretKey)).body.signal?.payload;
  const says = (payload: unknown) => d.until(said, (now) => Bun.deepEquals(now, payload));
  const put = (body: object) => d.call("PUT", "/api/v1/deployments/skew-protection-threshold", body, d.secretKey);
  const first = await d.deploy(tasks);
  const second = await d.deploy(tasks);
  expect(await said()).toBeUndefined();
  expect((await put({ version: first.version, task: "newer" })).status).toBe(200);
  await says({ tasks: { newer: first.version }, midTurnTasks: ["newer"] });
  expect((await put({ version: second.version })).status).toBe(200);
  await says({ environment: second.version, tasks: { newer: first.version }, midTurnTasks: ["new", "newer"] });
  expect(skewProtectionThresholdForTask(await said(), "newer")).toBe(second.version);
  expect(skewProtectionThresholdForTask(await said(), "old")).toBeUndefined();
  // Going back clears the one above it.
  expect((await d.promote(first.version, "?allowRollbacks=true")).status).toBe(200);
  await says({ tasks: { newer: first.version }, midTurnTasks: ["newer"] });
  await d.deploy([agent("newer", false), { id: "plain" }]);
  await says({ tasks: { newer: first.version } });
});

it("a reply half done goes on in the current version when that can, else in the one it began in", async () => {
  const d = await deployer();
  const session = async (name: string) => (await must(d.call("POST", "/api/v1/sessions", { type: "chat.agent", externalId: name, taskIdentifier: "chat", triggerConfig: { basePayload: {} } }, d.secretKey))).runId as string;
  const begun = async (id: string) => (await d.until(() => d.taken(id), ({ version }) => !!version)).version as string;
  const move = async (name: string, callingRunId: string, reason: string, handover?: object) =>
    begun((await must(d.call("POST", `/api/v1/sessions/${name}/end-and-continue`, { callingRunId, reason, handover }, d.secretKey))).runId);
  const threshold = (version: string) => must(d.call("PUT", "/api/v1/deployments/skew-protection-threshold", { version }, d.secretKey));

  const first = await d.deploy([agent("chat", true)]);
  const runs = await Promise.all(["a", "b", "c", "d"].map(session));
  for (const run of runs) expect(await begun(run)).toBe(first.version);
  const [a, b, c, e] = runs as [string, string, string, string];
  const second = await d.deploy([agent("chat", true)]);
  // Without a threshold it is a plain move, but still of a reply half done.
  expect(await move("a", a, "skew-threshold", { afterSteps: 1 })).toBe(second.version);
  await threshold(second.version);
  expect(await move("b", b, "skew-threshold", { afterSteps: 1 })).toBe(second.version);
  const third = await d.deploy([agent("chat", false)]);
  expect(await move("c", c, "skew-threshold", { afterSteps: 1 })).toBe(first.version);
  // One that ended its reply goes to the current version, whatever that can do.
  expect(await move("d", e, "manual")).toBe(third.version);
});
