// The list of runs, its filters and pages, and what a finished run gave back.
import { beforeAll, expect, test } from "bun:test";
import { auth, runs, tasks } from "@trigger.dev/sdk";
import { account } from "./target.ts";

const a = account();
const tag = `list-${crypto.randomUUID().slice(0, 8)}`;
const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const ids: string[] = [];

async function get(path: string, query: Record<string, string> = {}, key = a.prodKey) {
  const res = await fetch(new URL(`${path}?${new URLSearchParams(query)}`, a.url), { headers: { authorization: `Bearer ${key}` } });
  return { status: res.status, body: await res.json() };
}
const listed = async (query: Record<string, string>) =>
  (await get("/api/v1/runs", { "filter[tag]": tag, ...query })).body.data.map((run: { id: string }) => ids.indexOf(run.id)).sort();

beforeAll(async () => {
  auth.configure({ baseURL: a.url, accessToken: a.prodKey });
  const make = [
    () => tasks.trigger("list-one", { n: 0 }, { tags: [tag], metadata: { m: 1 } }),
    () => tasks.trigger("list-one", { n: 1 }, { tags: [tag, "extra"], delay: "1h" }),
    () => tasks.trigger("list-two", { n: 2 }, { tags: [tag], queue: "list-queue" }),
    () => tasks.trigger("list-two", { n: 3 }, { tags: [tag], ttl: "10m" }),
    () => tasks.trigger("list-two", { n: 4 }, { tags: [tag] }),
  ];
  for (const one of make) {
    ids.push((await one()).id);
    await Bun.sleep(5);
  }
  await runs.cancel(ids[4] as string);
  // The official server copies runs to the store it lists from a moment later.
  for (let i = 0; i < 100; i += 1) {
    const [all, canceled] = [await listed({}), await listed({ "filter[status]": "CANCELED" })];
    if (all.length === 5 && canceled.length === 1) return;
    await Bun.sleep(100);
  }
  throw new Error("the runs were not listed in 10 s");
}, 20_000);

test("a listed run has its environment and metadata, and no payload", async () => {
  const { status, body } = await get("/api/v1/runs", { "filter[tag]": tag });
  expect(status).toBe(200);
  expect(body.data.map((run: { id: string }) => run.id)).toEqual(ids.toReversed());
  expect(body.pagination).toEqual({});
  expect(body.appliedFilters).toEqual({ createdAt: { period: "7d", isDefault: true } });
  expect(body.data[4]).toMatchObject({
    // A run waits for a version once a worker finds nothing deployed that can take it.
    id: ids[0], status: expect.stringMatching(/^(QUEUED|PENDING_VERSION)$/), taskIdentifier: "list-one", createdAt: TIME, updatedAt: TIME, tags: [tag], metadata: { m: 1 },
    env: { id: expect.any(String), name: "prod" }, isTest: false, costInCents: 0, durationMs: 0, depth: 0, taskKind: "STANDARD",
    isQueued: true, isExecuting: false, isWaiting: false, isCompleted: false, isSuccess: false, isCancelled: false, isFailed: false,
  });
  expect(body.data[4]).not.toHaveProperty("payload");
  expect(body.data[3]).toMatchObject({ status: "DELAYED", delayedUntil: TIME });
});

test("filters narrow the list", async () => {
  expect(await listed({ "filter[status]": "DELAYED" })).toEqual([1]);
  expect(await listed({ "filter[status]": "DELAYED,CANCELED" })).toEqual([1, 4]);
  expect(await listed({ "filter[taskIdentifier]": "list-one" })).toEqual([0, 1]);
  expect(await listed({ "filter[queue]": "list-queue" })).toEqual([2]);
  expect(await listed({ "filter[isTest]": "true" })).toEqual([]);
  expect(await listed({ "filter[version]": "20200101.1" })).toEqual([]);
  expect(await listed({ "filter[createdAt][period]": "1h" })).toEqual([0, 1, 2, 3, 4]);
  expect(await listed({ "filter[createdAt][to]": "2020-01-01" })).toEqual([]);
});

test("pages go forward and back", async () => {
  const query = { "filter[tag]": tag, "page[size]": "2" };
  const page = async (more: object) => {
    const { body } = await get("/api/v1/runs", { ...query, ...more });
    return { at: body.data.map((run: { id: string }) => ids.indexOf(run.id)), ...body.pagination };
  };
  const first = await page({});
  expect(first).toEqual({ at: [4, 3], next: expect.any(String) });
  const second = await page({ "page[after]": first.next });
  expect(second).toEqual({ at: [2, 1], next: expect.any(String), previous: expect.any(String) });
  expect(await page({ "page[after]": second.next })).toEqual({ at: [0], previous: expect.any(String) });
  expect(await page({ "page[before]": second.previous })).toEqual({ at: [3, 4], next: expect.any(String) });
});

test("the SDK lists runs", async () => {
  const found: string[] = [];
  for await (const run of runs.list({ tag, limit: 2 })) found.push(run.id);
  expect(found).toEqual(ids.toReversed());
});

test("a personal token lists the runs of one environment of a project", async () => {
  const path = `/api/v1/projects/${a.projectRef}/runs`;
  const { body } = await get(path, { "filter[env]": "prod", "filter[tag]": tag }, a.pat);
  expect(body.data).toHaveLength(5);
  expect((await get(path, { "filter[env]": "dev", "filter[tag]": tag }, a.pat)).body.data).toEqual([]);
  expect((await get(path, { "filter[env]": "prod" })).status).toBe(401);
  expect(await get("/api/v1/projects/proj_nope/runs", { "filter[env]": "prod" }, a.pat)).toEqual({ status: 404, body: { error: "Project not found" } });
});

test("refuses filters it does not know", async () => {
  for (const [name, value] of [["filter[status]", "NOPE"], ["filter[isTest]", "maybe"], ["filter[machine]", "huge"], ["page[size]", "101"], ["page[size]", "0"]] as const)
    expect({ [name]: value, status: (await get("/api/v1/runs", { [name]: value })).status }).toEqual({ [name]: value, status: 400 });
});

test("a finished run has a result, one that is not has none", async () => {
  expect(await get(`/api/v1/runs/${ids[4]}/result`)).toEqual({
    status: 200,
    body: { ok: false, id: ids[4], taskIdentifier: "list-two", error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } },
  });
  const none = { status: 404, body: { error: "Run either doesn't exist or is not finished" } };
  expect(await get(`/api/v1/runs/${ids[0]}/result`)).toEqual(none);
  expect(await get("/api/v1/runs/run_nope/result")).toEqual(none);
});

test("a batch gives the results of its finished runs", async () => {
  const made = await tasks.batchTrigger("list-batch", [{ payload: 1 }, { payload: 2 }]);
  const runIds = [];
  for (let i = 0; i < 100 && runIds.length === 0; i += 1) {
    runIds.push(...(await get(`/api/v2/batches/${made.batchId}`)).body.runs);
    if (runIds.length < 2) await Bun.sleep(100);
  }
  expect(await get(`/api/v1/batches/${made.batchId}/results`)).toEqual({ status: 200, body: { id: made.batchId, items: [] } });
  await runs.cancel(runIds[1] as string);
  expect((await get(`/api/v1/batches/${made.batchId}/results`)).body.items).toEqual([
    { ok: false, id: runIds[1], taskIdentifier: "list-batch", error: { type: "INTERNAL_ERROR", code: "TASK_RUN_CANCELLED" } },
  ]);
  expect((await get("/api/v1/batches/batch_nope/results")).status).toBe(404);
});
