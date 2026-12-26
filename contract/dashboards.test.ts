// Dashboards of questions, kept for an organization, and the numbers of one queue.
import { expect, test } from "bun:test";
import { apiClientManager, type DashboardWidgetInput } from "@trigger.dev/core/v3";
import { auth, query } from "@trigger.dev/sdk";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const a = account();
type Json = Record<string, any>;
type Worker = Awaited<ReturnType<typeof startWorker>>;
const inside = <T>(w: Worker, work: () => Promise<T>) => apiClientManager.runWithConfig({ baseURL: a.url, accessToken: w.key }, work);
const PATH = "/api/v1/query/dashboards";

const chart = { type: "chart", chartType: "bar", xAxisColumn: "day", yAxisColumns: ["n"], groupByColumn: null, stacked: false, sortByColumn: null, sortDirection: "asc", aggregation: "sum" } as const;
const total: DashboardWidgetInput = { id: "total", title: " Total ", query: "SELECT count() AS n FROM runs", display: { type: "bignumber", column: "n", aggregation: "sum" } };
const table: DashboardWidgetInput = { title: "Rows", query: "SELECT run_id FROM runs", display: { type: "table" } };

/** Without the names chosen here and the times. */
const plain = (dashboard: Json): Json => ({
  ...dashboard, id: "dashboard", revision: "revision", createdAt: "time", updatedAt: "time",
  widgets: dashboard.widgets.map((widget: Json) => ({ ...widget, id: /^[\w-]{8}$/.test(widget.id) ? "made" : widget.id })),
});

test("a dashboard is made, changed whole or a widget at a time, and removed", async () => {
  const w = await startWorker([{ id: "one" }]);
  await inside(w, async () => {
    const { dashboards } = query;
    const empty = await dashboards.create({ title: "  Empty " });
    expect(plain(empty)).toMatchSnapshot("empty");
    expect(empty.id).toStartWith("dashboard_");
    const made = await dashboards.create({ title: "Mine", description: "What I look at", widgets: [{ title: "Top", display: { type: "title" } }, total, { ...table, position: { x: 6, y: 40, w: 6, h: 5 } }, table] });
    expect(plain(made)).toMatchSnapshot("made");
    expect(made.revision).toBe(made.updatedAt.toISOString());
    expect(await dashboards.retrieve(made.id)).toEqual(made);

    const renamed = await dashboards.update(made.id, { title: "Yours", revision: made.revision });
    expect([renamed.title, renamed.description, renamed.widgets, renamed.revision > made.revision]).toEqual(["Yours", "What I look at", made.widgets, true]);
    // What another change wrote is not written over.
    const late = await call("PATCH", `${PATH}/${made.id}`, w.key, { title: "Late", revision: made.revision });
    expect([late.status, late.body]).toMatchSnapshot("late");

    const added = await dashboards.widgets.add(made.id, { id: "by-day", title: "By day", query: "SELECT toStartOfDay(triggered_at) AS day, count() AS n FROM runs GROUP BY day", display: chart, fillGaps: true });
    expect([added.widgetId, plain(added.dashboard)]).toMatchSnapshot("added");
    const changed = await dashboards.widgets.update(made.id, "by-day", { title: "Each day", position: { x: 0, y: 0, w: 3, h: 3 } });
    expect(plain(changed)).toMatchSnapshot("changed");
    // Those it names again stay where they are; the others go.
    const replaced = await dashboards.replace(made.id, { widgets: [{ id: "new", title: "New", query: "SELECT run_id FROM runs", display: { type: "table", prettyFormatting: false } }, { ...total, title: "All" }] });
    expect(plain(replaced)).toMatchSnapshot("replaced");
    expect(plain(await dashboards.widgets.del(made.id, "new"))).toMatchSnapshot("without");

    const { dashboards: all } = await dashboards.list();
    const [overview, llm, ...custom] = all;
    expect([overview, llm]).toMatchSnapshot("built in");
    const ours = custom.filter(({ key }) => key === made.id || key === empty.id);
    expect(ours.map((one) => ({ ...one, key: "dashboard" }))).toMatchSnapshot("custom");

    expect(await dashboards.del(made.id)).toEqual({ id: made.id });
    await dashboards.del(empty.id);
    const gone = await call("GET", `${PATH}/${made.id}`, w.key);
    expect([gone.status, gone.body]).toMatchSnapshot("gone");
  });
}, 60_000);

test("a widget that cannot be drawn is refused, and so is a caller with no right to", async () => {
  const w = await startWorker([{ id: "one" }]);
  const made = await must(call("POST", PATH, w.key, { title: "Mine", widgets: [total] }));
  const one = `${PATH}/${made.id}`;
  const answer = async (method: string, path: string, body?: object, key = w.key) => {
    const { status, body: said } = await call(method, path, key, body);
    return [status, said];
  };
  expect({
    table: await answer("POST", PATH, { title: "x", widgets: [{ ...total, query: "SELECT 1 FROM nowhere" }] }),
    column: await answer("POST", PATH, { title: "x", widgets: [{ ...table, query: "SELECT nothing FROM runs" }] }),
    words: await answer("POST", `${one}/widgets`, { ...table, query: "hello" }),
    none: await answer("POST", `${one}/widgets`, { title: "x", display: { type: "table" } }),
    twice: await answer("PUT", one, { widgets: [total, total] }),
    taken: await answer("POST", `${one}/widgets`, total),
    unknown: await answer("PATCH", `${one}/widgets/nothing`, { title: "x" }),
    unknownGone: await answer("DELETE", `${one}/widgets/nothing`),
    lateGone: await answer("DELETE", `${one}/widgets/total?revision=before`),
    emptied: await answer("PATCH", `${one}/widgets/total`, { query: "" }),
    badChange: await answer("PATCH", `${one}/widgets/total`, { query: "SELECT nothing FROM runs" }),
    noDashboard: await answer("PUT", `${PATH}/dashboard_no`, { widgets: [] }),
    noneToRemove: await answer("DELETE", `${PATH}/dashboard_no`),
  }).toMatchSnapshot();
  const wrong = [{}, { title: " " }, { title: "x".repeat(201) }, { title: "x", more: 1 }, { title: "x", description: "d".repeat(2001) }, { title: "x", widgets: [{ ...total, id: "a b" }] }, { title: "x", widgets: [{ ...total, position: { x: 12, y: 0, w: 1, h: 1 } }] }, { title: "x", widgets: [{ ...total, display: { type: "pie" } }] }, { title: "x", widgets: [{ ...total, more: 1 }] }, { title: "x", widgets: [{ ...total, display: { type: "bignumber" } }] }];
  const said: number[] = [];
  for (const body of wrong) said.push((await call("POST", PATH, w.key, body)).status);
  expect(said).toEqual(wrong.map(() => 400));

  const token = (scopes: object) => inside(w, () => auth.createPublicToken({ scopes }));
  const reader = await token({ read: { query: true } });
  const other = await token({ read: { runs: true } });
  expect({ public: await answer("GET", PATH, undefined, reader), other: await answer("GET", PATH, undefined, other), write: await answer("DELETE", one, undefined, reader) }).toMatchSnapshot("tokens");
  await must(call("DELETE", one, w.key));
}, 60_000);

test("the numbers of one queue", async () => {
  const w = await startWorker([{ id: "slow", queue: { name: "busy", concurrencyLimit: 1 } }]);
  const path = "/api/v1/queues/busy/metrics?type=custom&period=1h";
  const ids = [await w.trigger("slow"), await w.trigger("slow"), await w.trigger("slow")];
  await w.done(ids[0]!, (await w.begin(ids[0]!)).snapshot);
  await Bun.sleep(3_000);
  await w.done(ids[1]!, (await w.begin(ids[1]!)).snapshot);
  const said = await until(() => must(call("GET", path, w.key)), (body) => body.startedCount === 2 && body.peakQueued >= 2, 60_000);
  expect(said).toEqual({
    queue: "busy", period: "1h", from: expect.any(String), to: expect.any(String), waitMs: { p50: expect.any(Number), p95: expect.any(Number) },
    peakQueued: expect.any(Number), startedCount: 2, startedPerMin: 0.03, throttledCount: expect.any(Number), bucketIntervalMs: 300_000, depthTrend: expect.any(Array),
  });
  expect([Date.parse(said.to) - Date.parse(said.from), Date.parse(said.to) % 300_000, said.depthTrend.length, said.depthTrend.at(-1) >= 2, said.waitMs.p95 >= said.waitMs.p50]).toEqual([3_600_000, 0, 12, true, true]);

  const { from, to, ...empty } = await must(call("GET", "/api/v1/queues/nothing%2Fhere/metrics", w.key));
  expect(empty).toMatchSnapshot("a queue nobody used");
  const long = await must(call("GET", "/api/v1/queues/slow/metrics?period=7d", w.key));
  expect([long.queue, long.bucketIntervalMs, long.depthTrend.length]).toMatchSnapshot("a week");
  const wrong: number[] = [];
  for (const ask of ["period=8d", "period=1", "period=0h", "type=id"]) wrong.push((await call("GET", `/api/v1/queues/busy/metrics?${ask}`, w.key)).status);
  expect(wrong).toEqual([400, 400, 400, 400]);
  const token = await inside(w, () => auth.createPublicToken({ scopes: { read: { query: "concurrency_metrics" } } }));
  const other = await inside(w, () => auth.createPublicToken({ scopes: { read: { runs: true } } }));
  expect([(await call("GET", path, token)).status, (await call("GET", path, other)).status]).toEqual([200, 403]);
}, 120_000);
