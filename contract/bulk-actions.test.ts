// One action over many runs: cancel them or run them again, by name or by filter.
import { expect, test } from "bun:test";
import { call, must, startWorker, until } from "./worker.ts";

type Worker = Awaited<ReturnType<typeof startWorker>>;
const PATH = "/api/v1/bulk-actions";
const said = async (answer: ReturnType<typeof call>) => {
  const { status, body } = await answer;
  if (body?.issues) delete body.issues;
  return [status, body];
};
const act = async (w: Worker, body: object) => (await must(w.call("POST", PATH, body))).id as string;
const ended = (w: Worker, id: string) => until(() => must(w.call("GET", `${PATH}/${id}`)), ({ status }) => status === "COMPLETED", 30_000);
/** The official finds runs by filter in its second store, which hears of them a little later. */
const listed = (w: Worker, query: string, count: number) =>
  until(async () => (await must(w.call("GET", `/api/v1/runs?${query}`))).data as any[], (runs) => runs.length === count, 30_000);

test("named runs are canceled, and one that had ended is counted apart", async () => {
  const w = await startWorker([{ id: "one" }]);
  const over = await w.trigger("one");
  await w.done(over, (await w.begin(over)).snapshot);
  const [first, second] = [await w.trigger("one"), await w.trigger("one", { delay: "1h" })];
  await listed(w, "", 3);
  const answer = await w.call("POST", PATH, { action: "cancel", runIds: [over, first, second, "run_nothing"], name: "Stop them" });
  expect(answer).toEqual({ status: 202, body: { id: expect.stringMatching(/^bulk_[a-z0-9]+$/) } });
  const { createdAt, completedAt, id, ...rest } = await ended(w, answer.body.id);
  expect([id, Date.parse(completedAt) >= Date.parse(createdAt)]).toEqual([answer.body.id, true]);
  expect(rest).toMatchSnapshot();
  expect([(await w.read(over)).status, (await w.read(first)).status, (await w.read(second)).status]).toEqual(["COMPLETED", "CANCELED", "CANCELED"]);
  expect((await w.read(first)).error).toEqual({ message: `Bulk action ${id} cancelled run` });
  // The one that had ended is of the action too.
  expect((await listed(w, `filter[bulkAction]=${id}`, 3)).map((run) => run.id).toSorted()).toEqual([over, first, second].toSorted());
  expect(await said(w.call("POST", `${PATH}/${id}/abort`))).toEqual([409, { error: `Bulk action group already completed: ${id}` }]);
}, 60_000);

test("the runs a filter finds run again, with what they had", async () => {
  const w = await startWorker([{ id: "one" }, { id: "two" }]);
  const runs = [await w.trigger("one", { tags: ["a"] }, { n: 1 }), await w.trigger("one", { tags: ["a", "b"] }, { n: 2 }), await w.trigger("one", { tags: ["c"] }), await w.trigger("two", { tags: ["a"] })];
  await listed(w, "filter[taskIdentifier]=one,two", 4);
  const id = await act(w, { action: "replay", filter: { taskIdentifier: "one", tag: ["a"], status: ["QUEUED", "COMPLETED"], period: "1d" } });
  expect((await ended(w, id)).counts).toEqual({ total: 2, success: 2, failure: 0 });
  const made = await listed(w, `filter[bulkAction]=${id}`, 2);
  expect(made.every((run) => run.taskIdentifier === "one" && !runs.includes(run.id))).toBe(true);
  const payloads = await Promise.all(made.map(async (run) => { const { payload, tags } = await w.read(run.id); return [payload, tags.toSorted()]; }));
  expect(payloads.toSorted((a, b) => a[0].n - b[0].n)).toEqual([[{ n: 1 }, ["a"]], [{ n: 2 }, ["a", "b"]]]);
  // By the runs of an action before it.
  const next = await act(w, { action: "cancel", filter: { bulkAction: id } });
  expect((await ended(w, next)).counts).toEqual({ total: 2, success: 2, failure: 0 });
}, 90_000);

test("more runs than one step takes", async () => {
  const w = await startWorker([{ id: "one" }]);
  const { id: batch } = await must(w.call("POST", "/api/v2/tasks/batch", { items: Array.from({ length: 130 }, () => ({ task: "one", payload: {}, options: {} })) })).then((b) => ({ id: b.id ?? b.batchId }));
  await listed(w, `filter[batch]=${batch}&page[size]=100`, 100);
  await until(async () => (await act(w, { action: "cancel", filter: { batch, status: "COMPLETED" } })).length > 0, Boolean);
  await Bun.sleep(2_000);
  const id = await act(w, { action: "cancel", filter: { batch, queue: { type: "task", name: "one" }, isTest: false } });
  expect((await ended(w, id)).counts).toEqual({ total: 130, success: 130, failure: 0 });
}, 90_000);

test("actions are listed newest first, in pages", async () => {
  const w = await startWorker([{ id: "one" }]);
  expect(await said(w.call("GET", PATH))).toEqual([200, { data: [], pagination: {} }]);
  const run = await w.trigger("one");
  const ids: string[] = [];
  for (const name of ["a", "b", "c"]) ids.unshift(await act(w, { action: "cancel", runIds: [run], name }));
  for (const id of ids) await ended(w, id);
  const page = async (query: string) => {
    const { data, pagination } = await must(w.call("GET", `${PATH}?${query}`));
    return { names: data.map((one: { name: string }) => one.name), pagination };
  };
  const first = await page("page[size]=2");
  expect([first.names, Object.keys(first.pagination)]).toEqual([["c", "b"], ["next"]]);
  const second = await page(`page[size]=2&page[after]=${first.pagination.next}`);
  expect([second.names, Object.keys(second.pagination)]).toEqual([["a"], ["previous"]]);
  const back = await page(`page[size]=2&page[before]=${second.pagination.previous}`);
  expect([back.names, Object.keys(back.pagination)]).toEqual([["c", "b"], ["next"]]);
  expect([(await w.call("GET", `${PATH}?page[size]=101`)).status, (await w.call("GET", `${PATH}?page[size]=0`)).status]).toEqual([400, 400]);
}, 60_000);

test("what is refused", async () => {
  const w = await startWorker([{ id: "one" }]);
  const run = await w.trigger("one");
  const offer = (body: object) => said(w.call("POST", PATH, body));
  const { token } = await must(w.call("POST", "/api/v1/auth/jwt", { claims: { scopes: ["read:runs"] } }));
  expect({
    many: await offer({ action: "cancel", runIds: Array.from({ length: 501 }, () => run) }),
    region: await offer({ action: "replay", runIds: [run], targetRegion: "moon" }),
    unknown: await said(w.call("GET", `${PATH}/bulk_nothing`)),
    abortUnknown: await said(w.call("POST", `${PATH}/bulk_nothing/abort`)),
    byReader: await said(call("POST", PATH, token, { action: "cancel", runIds: [run] })),
    list: await said(call("GET", PATH, token)),
  }).toMatchSnapshot();
  const wrong = [{}, { action: "stop", runIds: [run] }, { action: "cancel" }, { action: "cancel", filter: {} }, { action: "cancel", filter: { tag: [" "] } }, { action: "cancel", runIds: [] },
    { action: "cancel", runIds: [run], filter: { tag: "a" } }, { action: "cancel", runIds: [run], targetRegion: "x" }, { action: "cancel", runIds: [run], name: "x".repeat(256) }, { action: "cancel", filter: { status: "odd" } }];
  expect(await Promise.all(wrong.map(async (body) => (await w.call("POST", PATH, body)).status))).toEqual(wrong.map(() => 400));
}, 30_000);
