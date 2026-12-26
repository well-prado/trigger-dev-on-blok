// What the tables of queue and run metrics say, in TRQL, after runs whose every step the test decides.
import { expect, test } from "bun:test";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const a = account();
type Row = Record<string, any>;
type Worker = Awaited<ReturnType<typeof startWorker>>;
const rows = async (w: Worker, query: string) => (await must(call("POST", "/api/v1/query", w.key, { query }))).results as Row[];

const QUEUES = `SELECT queue, deltaSumTimestampMerge(enqueue_delta) AS came, deltaSumTimestampMerge(started_delta) AS taken, deltaSumTimestampMerge(ack_delta) AS left,
  deltaSumTimestampMerge(nack_delta) AS back, deltaSumTimestampMerge(dlq_delta) AS lost, max(max_queued) AS queued, max(max_running) AS running, max(max_limit) AS most,
  max(max_ck_backlogged) AS backlogged, max(max_ck_wait_ms) > 0 AS waited, sum(wait_ms_count) AS waits, sum(throttled_count) > 0 AS throttled, sum(wait_ms_sum) >= 0 AS known FROM concurrency_metrics GROUP BY queue ORDER BY queue`;

test("the queues say what came, was taken, went back and left, and how full they were", async () => {
  const w = await startWorker([{ id: "slow", queue: { name: "busy", concurrencyLimit: 1 }, retry: { maxAttempts: 2 } }, { id: "tenant", queue: { name: "keyed", concurrencyLimit: 1 } }, { id: "free" }]);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push(await w.trigger("slow"));
  const first = await w.begin(ids[0]!);
  // The others wait for it, long enough to be seen.
  await Bun.sleep(3_000);
  // A long wait before the next attempt sends it back to its queue.
  await w.end(ids[0]!, first.snapshot, { ok: false, retry: { timestamp: Date.now() + 61_000, delay: 61_000 }, error: { type: "BUILT_IN_ERROR", name: "Error", message: "again", stackTrace: "Error: again" } });
  await w.done(ids[1]!, (await w.begin(ids[1]!)).snapshot);
  await must(call("POST", `/api/v2/runs/${ids[2]}/cancel`, w.key));
  for (const concurrencyKey of ["a", "a", "b"]) await w.trigger("tenant", { concurrencyKey });
  await w.takeAll();
  const free = await w.trigger("free");
  await w.done(free, (await w.begin(free)).snapshot);

  const said = await until(() => rows(w, QUEUES), (all) => all.length === 3 && all[0]!.left === 2 && all[1]!.taken === 2 && all[1]!.waited === 1 && all[2]!.left === 1, 60_000);
  expect(said).toEqual([
    { queue: "busy", came: 3, taken: 2, left: 2, back: 1, lost: 0, queued: expect.any(Number), running: 1, most: 1, backlogged: 0, waited: 0, waits: 2, throttled: 1, known: 1 },
    { queue: "keyed", came: 3, taken: 2, left: 0, back: 0, lost: 0, queued: expect.any(Number), running: 2, most: 1, backlogged: expect.any(Number), waited: 1, waits: 2, throttled: expect.any(Number), known: 1 },
    { queue: "task/free", came: 1, taken: 1, left: 1, back: 0, lost: 0, queued: expect.any(Number), running: expect.any(Number), most: expect.any(Number), backlogged: 0, waited: 0, waits: 1, throttled: 0, known: 1 },
  ]);
  // How deep a queue was right when a run came is told a run more or less, and an official queue no run ever waited in is told empty.
  expect(said[0]!.queued).toBeWithin(2, 4);
  // Two keys wait if the look falls between the triggers and the taking, one after it.
  expect(said[1]!.backlogged).toBeWithin(1, 3);
  const keys = await rows(w, "SELECT concurrency_key, deltaSumTimestampMerge(enqueue_delta) AS came, deltaSumTimestampMerge(started_delta) AS taken, max(max_running) AS running, max(max_limit) AS most, sum(wait_ms_count) AS waits FROM concurrency_metrics_by_key WHERE queue = 'keyed' GROUP BY concurrency_key ORDER BY concurrency_key");
  expect(keys).toEqual([{ concurrency_key: "a", came: 2, taken: 1, running: expect.any(Number), most: 1, waits: 1 }, { concurrency_key: "b", came: 1, taken: 1, running: expect.any(Number), most: 1, waits: 1 }]);
  const [whole] = await rows(w, "SELECT max(max_env_queued) AS queued, max(max_env_running) AS running, max(max_env_limit) > 1 AS limited, sum(wait_ms_count) AS waits, sum(throttled_count) > 0 AS throttled FROM env_metrics");
  expect(whole).toEqual({ queued: expect.any(Number), running: expect.any(Number), limited: 1, waits: 5, throttled: 1 });
  expect(whole!.queued).toBeWithin(2, 7);
  expect(whole!.running).toBeWithin(2, 4);
}, 120_000);

test("a run that measured something finds it in the table of metrics", async () => {
  const w = await startWorker([{ id: "measured" }]);
  const run = await w.trigger("measured");
  const { execution } = await w.begin(run);
  const value = (given: string | number) => (typeof given === "string" ? { stringValue: given } : Number.isInteger(given) ? { intValue: given } : { doubleValue: given });
  const attributes = (all: Record<string, string | number>) => Object.entries(all).map(([key, given]) => ({ key, value: value(given) }));
  const now = BigInt(Date.now()) * 1_000_000n;
  const point = (more: object) => ({ timeUnixNano: String(now), startTimeUnixNano: String(now), attributes: attributes({ "ctx.run.id": run, "ctx.task.id": "measured", "ctx.attempt.number": 1, "ctx.machine.name": "small-1x", "ctx.environment.type": "DEVELOPMENT", "order.kind": "new" }), ...more });
  const metrics = [
    { name: "orders", sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: [point({ asInt: "3" })] } },
    { name: "size", gauge: { dataPoints: [point({ asDouble: 1.5 }), point({ asDouble: 2.5 })] } },
    { name: "took", histogram: { aggregationTemporality: 1, dataPoints: [point({ count: "4", sum: 10, bucketCounts: ["4"], explicitBounds: [] })] } },
  ];
  const send = async (trigger: boolean, scoped: object[]) => {
    const resource = [...attributes({ "ctx.environment.id": execution.environment.id, "ctx.organization.id": execution.organization.id, "ctx.project.id": execution.project.id, "ctx.machine.id": "machine_1", "worker.version": w.version }), ...(trigger ? [{ key: "$trigger", value: { boolValue: true } }] : [])];
    const res = await fetch(new URL("/otel/v1/metrics", a.url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resourceMetrics: [{ resource: { attributes: resource }, scopeMetrics: [{ scope: { name: "mine" }, metrics: scoped }] }] }) });
    expect([res.status, await res.json()]).toEqual([200, {}]);
  };
  await send(true, metrics);
  await send(false, metrics);

  const about = { run_id: run, task_identifier: "measured", attempt_number: 1, machine_id: "machine_1", machine_name: "small-1x", environment_type: "DEVELOPMENT", worker_version: w.version, worker_id: "", kind: "new", close: 1 };
  const said = await until(() => rows(w, "SELECT metric_name, metric_type, metric_value, run_id, task_identifier, attempt_number, machine_id, machine_name, environment_type, worker_version, worker_id, attributes.order.kind AS kind, now() - bucket_start < 60 AS close FROM metrics WHERE run_id != '' ORDER BY metric_name, metric_value"), (all) => all.length >= 4, 60_000);
  expect(said).toEqual([
    { metric_name: "orders", metric_type: "sum", metric_value: 3, ...about }, { metric_name: "size", metric_type: "gauge", metric_value: 1.5, ...about },
    { metric_name: "size", metric_type: "gauge", metric_value: 2.5, ...about }, { metric_name: "took", metric_type: "histogram", metric_value: 2.5, ...about },
  ]);
}, 120_000);
