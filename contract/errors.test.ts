// Errors: failed runs grouped by what went wrong, and what a person says about a group.
import { beforeAll, expect, test } from "bun:test";
import { auth, configure } from "@trigger.dev/sdk";
import { account } from "./target.ts";
import { call, startWorker, until } from "./worker.ts";

const TIME = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
const thrown = (message: string, name = "Error") => ({ type: "BUILT_IN_ERROR", name, message, stackTrace: `${name}: ${message}\n    at run (src/tasks.ts:3:9)` });
let paid: string[];
let worker: Awaited<ReturnType<typeof startWorker>>;

/** Runs that end with these errors, one after another. */
async function fail(...ends: [task: string, error: object][]) {
  const ids: string[] = [];
  for (const [task] of ends) ids.push(await worker.trigger(task));
  for (const [i, [, error]] of ends.entries()) await worker.end(ids[i]!, (await worker.begin(ids[i]!)).snapshot, { ok: false, error });
  return ids;
}
const list = async (query: Record<string, string> = {}, key = worker.key) => call("GET", `/api/v1/errors?${new URLSearchParams(query)}`, key);
const groups = async (query: Record<string, string> = {}) => (await list(query)).body.data as any[];
const named = async (query: Record<string, string>) => (await groups(query)).map((group) => group.errorMessage).toSorted();
const one = async (message: string) => (await groups()).find((group) => group.errorMessage === message);

// Texts that differ only in what changes from run to run, and the fingerprint each gets on the official server.
const SAME = ["Order 12345 of user_abcdefgh12 was refused", "Order 99887 of user_zyxwvuts98 was refused"];
const ALONE: [object, string, string, string][] = [
  [{ type: "STRING_ERROR", raw: "plain text" }, "Error", "plain text", "625a9a3f80ba15fd"],
  [{ type: "CUSTOM_ERROR", raw: '{"code":7}' }, "Error", '{"code":7}', "f121c08d7741adf7"],
  [{ type: "INTERNAL_ERROR", code: "TASK_RUN_CRASHED", message: "Out of memory" }, "TASK_RUN_CRASHED", "Out of memory", "6140b82dce4bb103"],
  [thrown("", "PaymentRefused"), "PaymentRefused", "PaymentRefused", "ba635814ecf22a37"],
  [thrown("GET https://api.example.com/v1/x?id=1 at 2026-01-02T03:04:05.678Z for a@b.com, 0xDEADBEEF00 in /usr/lib/node/x.js"), "Error", "GET https://api.example.com/v1/x?id=1 at 2026-01-02T03:04:05.678Z for a@b.com, 0xDEADBEEF00 in /usr/lib/node/x.js", "b8dd4bdc93b4aa7a"],
  [thrown('Não achei "um texto entre aspas bem comprido" às 1700000000, é1234'), "Error", 'Não achei "um texto entre aspas bem comprido" às 1700000000, é1234', "570f31fc7a85acf7"],
];

beforeAll(async () => {
  worker = await startWorker([{ id: "pay", retry: { maxAttempts: 1 } }, { id: "send", retry: { maxAttempts: 1 } }]);
  paid = await fail(["pay", thrown(SAME[0]!)], ["pay", thrown(SAME[1]!)], ["send", thrown(SAME[0]!)], ...ALONE.map(([error]) => ["send", error] as [string, object]));
  // One that ends well, and one canceled, are no errors.
  const well = await worker.trigger("pay");
  await worker.done(well, (await worker.begin(well)).snapshot);
  await call("POST", `/api/v2/runs/${await worker.trigger("pay")}/cancel`, worker.key);
  // The official server hears of a run in the store it groups from a moment later.
  await until(() => groups(), (all) => all.reduce((sum, group) => sum + group.count, 0) === 3 + ALONE.length, 30_000);
}, 90_000);

test("a repeated error is one group for each task", async () => {
  const all = await groups();
  expect(all.length).toBe(2 + ALONE.length);
  const [pay] = all;
  expect(pay).toEqual({
    id: `error_${pay.fingerprint}`, fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/), taskIdentifier: "pay", errorType: "Error", errorMessage: expect.stringMatching(/^Order \d+ of /),
    status: "unresolved", count: 2, firstSeen: TIME, lastSeen: TIME, resolvedAt: null, ignoredUntil: null,
  });
  expect(Date.parse(pay.lastSeen)).toBeGreaterThan(Date.parse(pay.firstSeen));
  expect(all.find((group) => group.taskIdentifier === "send" && group.errorMessage === SAME[0])).toMatchObject({ fingerprint: pay.fingerprint, count: 1 });
  for (const [, errorType, errorMessage, fingerprint] of ALONE) expect(await one(errorMessage)).toMatchObject({ errorType, fingerprint });
});

test("the list is narrowed by task, state, text, version and time", async () => {
  expect(await named({ "filter[taskIdentifier]": "pay" })).toEqual([expect.stringMatching(/^Order /)]);
  expect((await groups({ "filter[taskIdentifier]": "pay,send" })).length).toBe(8);
  expect(await named({ "filter[search]": "PLAIN" })).toEqual(["plain text"]);
  expect(await named({ "filter[search]": "paymentref" })).toEqual(["PaymentRefused"]);
  expect(await named({ "filter[search]": "100%" })).toEqual([]);
  expect((await groups({ "filter[version]": worker.version })).length).toBe(8);
  expect(await groups({ "filter[version]": "20200101.1" })).toEqual([]);
  expect(await groups({ "filter[status]": "resolved,ignored" })).toEqual([]);
  expect((await groups({ "filter[status]": "unresolved" })).length).toBe(8);
  expect((await groups({ "filter[period]": "1h" })).length).toBe(8);
  expect(await groups({ "filter[from]": "2020-01-01", "filter[to]": "2020-02-01" })).toEqual([]);
  const wrong = await list({ "filter[status]": "resolved,gone" });
  expect(wrong.status).toBe(400);
  expect(JSON.stringify(wrong.body)).toContain("Invalid status values: gone. Allowed: unresolved, resolved, ignored.");
  expect((await list({ "page[size]": "0" })).status).toBe(400);
  expect((await list({}, "tr_dev_000000000000000000000000")).status).toBe(401);
});

test("pages go from the most frequent on, and back", async () => {
  const ids = (await groups()).map((group) => `${group.id} ${group.taskIdentifier}`);
  const page = async (query: Record<string, string>) => {
    const { body } = await list({ "page[size]": "3", ...query });
    return { ids: body.data.map((group: any) => `${group.id} ${group.taskIdentifier}`), ...body.pagination };
  };
  const first = await page({});
  expect(first).toEqual({ ids: ids.slice(0, 3), next: expect.any(String) });
  const second = await page({ "page[after]": first.next });
  expect(second).toEqual({ ids: ids.slice(3, 6), next: expect.any(String), previous: expect.any(String) });
  expect(await page({ "page[after]": second.next })).toEqual({ ids: ids.slice(6), previous: expect.any(String) });
  expect(await page({ "page[before]": second.previous })).toEqual({ ids: ids.slice(0, 3), next: expect.any(String) });
});

test("a group is read, resolved, ignored and opened again", async () => {
  const { id, fingerprint } = await one("Out of memory");
  const read = async () => (await call("GET", `/api/v1/errors/${id}`, worker.key)).body;
  const say = (what: string, body: unknown = {}) => call("POST", `/api/v1/errors/${id}/${what}`, worker.key, body);
  const plain = {
    id, fingerprint, taskIdentifier: "send", errorType: "TASK_RUN_CRASHED", errorMessage: "Out of memory", count: 1, firstSeen: TIME, lastSeen: TIME, affectedVersions: [worker.version],
    status: "unresolved", resolvedAt: null, resolvedInVersion: null, resolvedBy: null, ignoredAt: null, ignoredUntil: null, ignoredReason: null, ignoredByUserId: null,
    ignoredUntilOccurrenceRate: null, ignoredUntilTotalOccurrences: null,
  };
  expect(await read()).toEqual(plain);

  expect(await say("resolve", { resolvedInVersion: "20270101.1" })).toEqual({ status: 200, body: { ...plain, status: "resolved", resolvedAt: TIME, resolvedInVersion: "20270101.1" } });
  expect(await named({ "filter[status]": "resolved" })).toEqual(["Out of memory"]);
  expect((await groups({ "filter[status]": "unresolved" })).length).toBe(7);
  expect((await one("Out of memory")).resolvedAt).toEqual(TIME);

  const ignored = await say("ignore", { duration: 3_600_000, occurrenceRate: 5, totalOccurrences: 10, reason: "known" });
  expect(ignored).toEqual({
    status: 200,
    body: { ...plain, status: "ignored", ignoredAt: TIME, ignoredUntil: TIME, ignoredReason: "known", ignoredUntilOccurrenceRate: 5, ignoredUntilTotalOccurrences: 10 },
  });
  expect(Date.parse(ignored.body.ignoredUntil) - Date.parse(ignored.body.ignoredAt)).toBe(3_600_000);
  expect((await one("Out of memory"))).toMatchObject({ status: "ignored", ignoredUntil: ignored.body.ignoredUntil, resolvedAt: null });
  expect((await say("ignore", { duration: -1 })).status).toBe(400);

  expect(await say("unresolve")).toEqual({ status: 200, body: plain });
  expect(await named({ "filter[status]": "resolved,ignored" })).toEqual([]);
});

test("one nobody made is not found, and what a public token reads is what it names", async () => {
  const missing = `/api/v1/errors/error_${"0".repeat(16)}`;
  expect(await call("GET", missing, worker.key)).toEqual({ status: 404, body: { error: "Not found" } });
  expect(await call("POST", `${missing}/resolve`, worker.key, {})).toEqual({ status: 404, body: { error: "Resource not found" } });

  const { id } = await one("plain text");
  configure({ baseURL: account().url, accessToken: worker.key });
  const token = (scopes: object) => auth.createPublicToken({ scopes });
  const reader = await token({ read: { errors: true } });
  expect((await list({}, reader)).status).toBe(200);
  expect((await call("GET", `/api/v1/errors/${id}`, reader)).status).toBe(200);
  expect((await call("POST", `/api/v1/errors/${id}/resolve`, reader, {})).status).toBe(403);
  expect((await list({}, await token({ read: { runs: true } }))).status).toBe(403);
});

test("the runs behind a group are listed by its id", async () => {
  const { id } = (await groups())[0];
  const found = async (error: string) => (await call("GET", `/api/v1/runs?${new URLSearchParams({ "filter[error]": error, "filter[taskIdentifier]": "pay" })}`, worker.key)).body.data.map((run: any) => run.id);
  expect(await found(id)).toEqual(paid.slice(0, 2).toReversed());
  expect(await found(`error_${"0".repeat(16)}`)).toEqual([]);
});

test("a group is of its own environment, and nobody else reads or changes it", async () => {
  const [{ id }] = await groups();
  const stranger = await startWorker([]);
  expect((await list({}, stranger.key)).body.data).toEqual([]);
  expect((await call("GET", `/api/v1/errors/${id}`, stranger.key)).status).toBe(404);
  for (const what of ["resolve", "ignore", "unresolve"]) expect((await call("POST", `/api/v1/errors/${id}/${what}`, stranger.key, {})).status).toBe(404);
});
