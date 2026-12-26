// The page of logs: what it lists, finds and tells of each, and how it goes on with a long list.
//   TARGET=blok bun account.ts && TARGET=blok bun test dashboard-logs.test.ts
// The official needs its spans and its search table in ClickHouse: OFFICIAL_SPANS=clickhouse_v2 official/up.sh
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { exporter, hex } from "./exporter.ts";
import { closeBrowser, open, owner, says, troubles, visitorPage } from "./page.ts";
import { api } from "./person.ts";
import { TARGET, account } from "./target.ts";
import { startWorker, until } from "./worker.ts";

type Log = { id: string; runId: string; message: string; kind: string; status: string; level: string; duration: number; startTime: string; triggeredTimestamp: string; parentSpanId: string | null };
type Answer = { logs: Log[]; pagination: { next?: string }; pageSize: number; searchProgress: { complete: boolean }; searchExpansion?: { nextPeriod: string } | null };

let page: Page;
let env: string;
let browser: Awaited<ReturnType<typeof owner>>;
let ids: { failed: string; canceled: string; done: string };

const read = async (query: string) => {
  const res = await browser.open(`/resources${env}/logs?${query}`);
  return { status: res.status, text: await res.text() };
};
/** All that matches: a server may look at a part of the time in each answer. */
async function found(query: string) {
  const logs: Log[] = [];
  let last: Answer;
  let cursor = "";
  do {
    last = JSON.parse((await read(`${query}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)).text) as Answer;
    logs.push(...last.logs);
    cursor = last.pagination.next ?? "";
  } while (cursor);
  return { logs, last };
}
const messages = async (query: string) => (await found(query)).logs.map((log) => log.message).toSorted();

const LINES = [["Tracing it", 1], ["Debugging it", 5], ["Looking FOR ação", 9], ["A plain log", 10], ["Careful now", 13], ["Not found", 17], ["Fatal it", 21]] as const;

beforeAll(async () => {
  const w = await startWorker([{ id: "a", retry: { maxAttempts: 1 } }, { id: "b" }]);
  const project = (await api<any[]>("GET", "/api/v1/projects", undefined, account().pat)).find((one) => one.externalRef === w.projectRef)!;
  env = `/orgs/${project.organization.slug}/projects/${project.slug}/env/dev`;
  const failed = await w.trigger("a");
  const out = await exporter(w, failed);
  const [attempt, body] = [hex(8), hex(8)];
  await out.spans({ id: attempt, parent: out.root, name: "Attempt 1" }, { id: hex(8), parent: attempt, name: "still open", partial: true });
  await out.spans({
    id: body, parent: attempt, name: "run()", ms: 40, failed: true, attributes: { "order.id": 7, "order.items.[0]": "Pen Drive" },
    events: [{ name: "exception", after: 20, properties: { "exception.type": "Error", "exception.message": "no ink left", "exception.stacktrace": "Error: no ink left" } }, { name: "note", after: 20, properties: { x: 1 } }],
  });
  for (const [at, [text, severity]] of LINES.entries()) await out.log(body, text, severity, { "payload.n": at, "payload.path": "/tmp/x_1%" });
  await w.end(failed, out.snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "RangeError", message: "boom went it", stackTrace: "RangeError: boom" } });
  const canceled = await w.trigger("b");
  await w.call("POST", `/api/v2/runs/${canceled}/cancel`);
  const done = await w.trigger("b");
  await w.done(done, (await w.begin(done)).snapshot);
  ids = { failed, canceled, done };
  browser = await owner();
  await until(() => found("period=1h"), ({ logs }) => logs.length >= 13);
  page = await visitorPage(browser.cookies);
}, 90_000);
afterAll(closeBrowser);

const it = (name: string, body: () => Promise<void>) => test(name, body, 60_000);

it("lists what ended, newest first, and nothing that is still open", async () => {
  const { logs, last } = await found("period=1h");
  expect(last).toMatchObject({ pageSize: 50, searchProgress: { complete: true } });
  expect(logs.map((log) => log.triggeredTimestamp)).toEqual(logs.map((log) => log.triggeredTimestamp).toSorted().reverse());
  const told = Object.fromEntries(logs.map((log) => [`${log.message} ${log.runId === ids.canceled ? "canceled" : ""}`.trim(), [log.level, log.kind, log.status]]));
  expect(told).toEqual({
    b: ["TRACE", "SPAN", "OK"], "b canceled": ["TRACE", "SPAN", "CANCELLED"], "boom went it": ["ERROR", "SPAN", "ERROR"], "Attempt 1": ["TRACE", "SPAN", "OK"], "run()": ["ERROR", "SPAN", "ERROR"], "no ink left": ["ERROR", "SPAN_EVENT", "ERROR"],
    "Tracing it": ["TRACE", "SPAN", "OK"], "Debugging it": ["DEBUG", "LOG_DEBUG", "OK"], "Looking FOR ação": ["INFO", "LOG_INFO", "OK"], "A plain log": ["INFO", "LOG_INFO", "OK"], "Careful now": ["WARN", "LOG_WARN", "OK"],
    "Not found": ["ERROR", "LOG_ERROR", "ERROR"], "Fatal it": ["ERROR", "LOG_ERROR", "ERROR"],
  });
});

it("finds whole words, parts of what has more than letters, and what the filters ask", async () => {
  const lines = LINES.map(([text]) => text as string).toSorted();
  const cases: Record<string, string[]> = {
    "search=looking": ["Looking FOR ação"], "search=loo": [], "search=looking%20for": ["Looking FOR ação"], "search=A%C3%87%C3%83O": ["Looking FOR ação"], "search=pen": ["run()"], "search=boom": ["boom went it"], "search=ink": ["no ink left"],
    "search=%22path%22:": lines, "search=x_1%25": lines, "search=/tmp/x": lines, "search=zzz": [],
    "levels=ERROR": ["Fatal it", "Not found", "boom went it", "no ink left", "run()"], "levels=WARN&levels=DEBUG": ["Careful now", "Debugging it"], "levels=TRACE": ["Attempt 1", "Tracing it", "b"], "tasks=b": ["b", "b"],
    [`runId=${ids.done}`]: ["b"], [`runId=${ids.failed}&levels=INFO`]: ["A plain log", "Looking FOR ação"], "from=1000&to=2000": [],
  };
  for (const [query, wanted] of Object.entries(cases)) expect([query, await messages(query.startsWith("from") ? query : `period=1h&${query}`)]).toEqual([query, wanted]);
  expect((await found("search=zzz")).last.searchExpansion).toEqual({ nextPeriod: "7d" });
  const short = await read("search=ab");
  expect(short.status).toBe(422);
  expect(short.text).toContain("Log searches must be at least 3 characters.");
});

it("goes on from where a page ended, with none lost or told twice", async () => {
  const { logs } = await found("period=1h");
  const small = await found("period=1h&pageSize=2");
  expect(small.last.pageSize).toBe(2);
  expect(new Set(small.logs.map((log) => `${log.id} ${log.kind}`)).size).toBe(small.logs.length);
  expect(small.logs.map((log) => log.id).toSorted()).toEqual(logs.map((log) => log.id).toSorted());
});

it("tells one log whole", async () => {
  const { logs } = await found("period=1h");
  const one = async (message: string) => {
    const res = await browser.open(`/resources${env}/logs/${encodeURIComponent(logs.find((log) => log.message === message)!.id)}`);
    const { attributes, rawAttributes, runStatus, message: name } = (await res.json()) as any;
    expect(JSON.parse(rawAttributes)).toEqual(attributes);
    return { attributes, runStatus, name };
  };
  const runStatus = "COMPLETED_WITH_ERRORS";
  expect(await one("run()")).toEqual({ name: "run()", runStatus, attributes: { order: { id: 7, items: ["Pen Drive"] } } });
  expect(await one("boom went it")).toEqual({ name: "a", runStatus, attributes: { error: { name: "RangeError", message: "boom went it", stackTrace: "RangeError: boom" } } });
  expect(await one("no ink left")).toEqual({ name: "exception", runStatus, attributes: { error: { name: "Error", message: "no ink left", stackTrace: "Error: no ink left" } } });
  expect((await browser.open(`/resources${env}/logs/${encodeURIComponent("a::b::c::2026-01-01 00:00:00.000000000")}`)).status).toBe(404);
});

it("the page lists, searches, filters and opens a log", async () => {
  await open(page, `${env}/logs`);
  await says(page, "Careful now");
  await page.getByText("Looking FOR ação").first().click();
  await says(page, "/tmp/x_1%");
  expect(new URL(page.url()).searchParams.get("log")).toContain("::");
  await page.reload();
  await says(page, "/tmp/x_1%");
  await open(page, `${env}/logs`);
  await page.getByPlaceholder(/Search/).first().fill("careful");
  await page.keyboard.press("Enter");
  await page.waitForURL(/search=careful/);
  await page.getByText("A plain log").waitFor({ state: "detached" });
  await says(page, "now");
  await open(page, `${env}/logs?levels=ERROR&period=1h`);
  await says(page, "boom went it");
  expect(await page.getByText("Attempt 1").count()).toBe(0);
  await open(page, `${env}/logs?search=ab`);
  await says(page, "Log searches must be at least 3 characters.");
  await open(page, `${env}/logs?search=zzz`);
  await page.getByRole("button", { name: "Search last 7 days" }).click();
  await page.waitForURL(/period=7d/);
  expect(troubles).toEqual([]);
});
