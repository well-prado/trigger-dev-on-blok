// A run started again with some of it changed.
import { expect, test } from "bun:test";
import { deployer } from "./deployer.ts";
import { recorded } from "./recorded.ts";
import { must, startWorker } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
const it = (name: string, body: () => Promise<void>) => test.concurrent(name, body, 60_000);
const record = recorded("replay");
const FIRST = { tags: ["a"], metadata: { m: 1 }, queue: { name: "first" }, concurrencyKey: "k", machine: "small-2x", maxAttempts: 2, maxDuration: 60, priority: 5, ttl: "1h", idempotencyKey: "one" };
const replay = (w: Worker, id: string, body?: unknown) => w.call("POST", `/api/v1/runs/${id}/replay`, body);
const worker = async () => {
  const w = await startWorker([]);
  await w.register([{ id: "one" }], "a", { queues: [{ name: "first" }, { name: "second" }] });
  return w;
};

/** What a run was made with, as the API and its worker see it. */
async function made(w: Worker, id: string) {
  const run = await w.read(id);
  const seen = { status: run.status === "DELAYED" ? "DELAYED" : "ready", payload: run.payload ?? null, metadata: run.metadata ?? null, tags: run.tags.toSorted(), ttl: run.ttl ?? null, key: run.idempotencyKey ?? null, isTest: run.isTest };
  if (seen.status === "DELAYED") return seen;
  const taken: any = await w.take(id);
  const { execution } = await must(w.start(id, taken.snapshot.friendlyId));
  const { machine, queue } = execution;
  return { ...seen, machine: machine.name, queue: queue.name, keyInCode: execution.run.idempotencyKey ?? null, priority: execution.run.priority ?? null, maxAttempts: execution.run.maxAttempts ?? null, maxDuration: execution.run.maxDuration ?? null, payloadType: execution.run.payloadType, isReplay: execution.run.isReplay ?? null };
}

it("each part of a run can be changed, and the rest stays", async () => {
  const w = await worker();
  const id = await w.trigger("one", FIRST, { n: 1 });
  await w.done(id, (await w.begin(id)).snapshot);
  const changes: Record<string, unknown> = {
    nothing: undefined,
    "an empty body": {},
    payload: { payload: { n: 2 } },
    "a payload that is text": { payload: "text" },
    "a payload that is null": { payload: null },
    "a payload in superjson": { payload: '{"json":{"at":"2026-01-01T00:00:00.000Z"},"meta":{"values":{"at":["Date"]}}}', payloadType: "application/super+json" },
    metadata: { metadata: { m: 2 } },
    tags: { tags: ["x", "y"] },
    "one tag": { tags: "x" },
    "no tags": { tags: [] },
    queue: { queue: "second" },
    "the key of its queue": { concurrencyKey: "other" },
    machine: { machine: "large-1x" },
    delay: { delay: "1h" },
    ttl: { ttl: "5m" },
    "ttl in seconds": { ttl: 90 },
    "attempts, length and priority": { maxAttempts: 7, maxDuration: 120, priority: 3 },
  };
  // All are made before the first is taken: the official holds a call for work that finds none for 10 s.
  const answers: [string, string][] = [];
  for (const [name, body] of Object.entries(changes)) answers.push([name, (await must(replay(w, id, body))).id]);
  const seen: Record<string, unknown> = {};
  for (const [name, again] of answers) seen[name] = await made(w, again);
  record("changes", seen);
});

it("a run is started again once for each key", async () => {
  const w = await worker();
  const id = await w.trigger("one", {}, { n: 1 });
  const again = async (body: object) => (await must(replay(w, id, body))).id as string;
  const first = await again({ idempotencyKey: "again" });
  expect(first).not.toBe(id);
  expect(await again({ idempotencyKey: "again" })).toBe(first);
  const short = await again({ idempotencyKey: "short", idempotencyKeyTTL: "1s" });
  await Bun.sleep(1_200);
  expect(await again({ idempotencyKey: "short", idempotencyKeyTTL: "1s" })).not.toBe(short);
});

it("a change that cannot be made is refused", async () => {
  const w = await worker();
  const id = await w.trigger("one", {}, { n: 1 });
  const refused: Record<string, unknown> = {};
  for (const [name, body] of Object.entries({
    "a queue nobody has": { queue: "nothing" },
    "too many tags": { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) },
  })) refused[name] = await replay(w, id, body);
  record("refusals", refused);
  // Each server says in its own words what is wrong with the shape of a body.
  for (const body of [[1, 2], { nothing: 1 }, { payload: { n: 1 }, payloadType: "application/super+json" }, { payloadType: "text/plain", payload: "a" }, { machine: "huge" }, { maxAttempts: 0 }, { idempotencyKey: "k".repeat(2049) }, { metadata: "m" }, 7]) {
    expect([body, (await replay(w, id, body)).status]).toEqual([body, 400]);
  }
});

it("deployed code runs again on the version asked for", async () => {
  const d = await deployer();
  const first = await d.deploy([{ id: "one" }]);
  const second = await d.deploy([{ id: "one" }]);
  const id = await d.trigger("one", { lockToVersion: first.version });
  const version = async (body: object) => {
    const { status, body: said } = await d.call("POST", `/api/v1/runs/${id}/replay`, body, d.secretKey);
    return status === 200 ? ((await d.run(said.id)).version ?? null) : { status, said };
  };
  const name = (value: unknown) => (value === first.version ? "first" : value === second.version ? "second" : value);
  record("versions", { itself: name(await version({})), named: name(await version({ version: first.version })), latest: name(await version({ version: "latest" })), "none such": await version({ version: "20200101.1" }), region: await version({ region: "moon" }) });
});
