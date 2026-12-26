// Questions asked in TRQL, the original's own SQL. Its examples come from the page about it in the original's documentation.
import { expect, test } from "bun:test";
import { apiClientManager } from "@trigger.dev/core/v3";
import { query } from "@trigger.dev/sdk";
import { account } from "./target.ts";
import { call, must, startWorker, until } from "./worker.ts";

const a = account();
type Row = Record<string, any>;
type Worker = Awaited<ReturnType<typeof startWorker>>;

const ask = (key: string, body: object | string) => call("POST", "/api/v1/query", key, typeof body === "string" ? { query: body } : body);
/** One at a time. */
async function each<T, R>(list: T[], look: (one: T) => Promise<R>): Promise<R[]> {
  const all: R[] = [];
  for (const one of list) all.push(await look(one));
  return all;
}
const inside = <T>(w: Worker, work: () => Promise<T>) => apiClientManager.runWithConfig({ baseURL: a.url, accessToken: w.key }, work);

/** One environment for the tests that only read: four runs that ended each in its own way, and one that waits. */
let made: ReturnType<typeof make> | undefined;
const example = () => (made ??= make());
async function make() {
  const w = await startWorker([{ id: "email" }, { id: "report", retry: { maxAttempts: 1 } }]);
  const ok = await w.trigger("email", { tags: ["user_12345", "gold"], idempotencyKey: "same", ttl: "1h", machine: "small-2x", idempotencyKeyOptions: { key: "mine", scope: "run" } }, { to: "a" });
  await w.done(ok, (await w.begin(ok)).snapshot, { message: "sent", count: 3, externalId: "something", deep: { list: [1, 2] } });
  const plain = await w.trigger("email");
  await w.done(plain, (await w.begin(plain)).snapshot, "just text");
  const failed = await w.trigger("report", { tags: ["user_67890"] });
  await w.end(failed, (await w.begin(failed)).snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "TypeError", message: "no such page", stackTrace: "TypeError: no such page\n    at run" } });
  const canceled = await w.trigger("report", { delay: "1h", concurrencyKey: "k" });
  await must(call("POST", `/api/v2/runs/${canceled}/cancel`, w.key));
  const queued = await w.trigger("report");
  const rows = async (body: object | string) => (await must(ask(w.key, body))).results as Row[];
  // What is asked is a copy of the runs, a moment behind them.
  await until(() => rows("SELECT run_id, status FROM runs WHERE status IN ('Completed', 'Failed', 'Canceled', 'Queued')"), (all) => all.length === 5, 30_000);
  return { w, rows, ok, plain, failed, canceled, queued, answer: (body: object | string) => ask(w.key, body) };
}
// One after another: an environment may ask three questions at a time.
const it = (name: string, body: (e: Awaited<ReturnType<typeof make>>) => Promise<void>) => test(name, async () => body(await example()), 60_000);
/** A whole output is text, its members in the order of their names. */
const SENT = JSON.stringify({ count: 3, deep: { list: [1, 2] }, externalId: "something", message: "sent" });
const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{3})?$/;

it("a run has the columns of the original", async ({ rows, ok, w }) => {
  const [run] = await rows(`SELECT run_id, environment, project, environment_type, attempt_count, status, is_finished, task_identifier, queue, batch_id,
    root_run_id, parent_run_id, depth, is_root_run, is_child_run, idempotency_key, idempotency_key_scope, region, triggered_at, queued_at, dequeued_at,
    executed_at, completed_at, delay_until, has_delay, expired_at, ttl, usage_duration, compute_cost, invocation_cost, total_cost, output, error, tags,
    task_version, sdk_version, cli_version, machine, is_test, is_warm_start, concurrency_key, max_duration, bulk_action_group_ids, execution_duration,
    total_duration, queued_duration FROM runs WHERE run_id = '${ok}'`);
  const { triggered_at, queued_at, dequeued_at, executed_at, completed_at, execution_duration, total_duration, queued_duration, project, ...rest } = run!;
  for (const time of [triggered_at, queued_at, dequeued_at, executed_at, completed_at]) expect(time).toMatch(TIME);
  for (const length of [execution_duration, total_duration, queued_duration]) expect(length).toBeNumber();
  expect(project).toStartWith("proj_");
  expect(rest).toEqual({
    run_id: ok, environment: "dev", environment_type: "DEVELOPMENT", attempt_count: 1, status: "Completed", is_finished: true, task_identifier: "email",
    queue: "task/email", batch_id: null, root_run_id: null, parent_run_id: null, depth: 0, is_root_run: true, is_child_run: false, idempotency_key: "mine",
    idempotency_key_scope: "run", region: expect.any(String), delay_until: null, has_delay: false, expired_at: null, ttl: "1h", usage_duration: 5, compute_cost: 0,
    invocation_cost: 0, total_cost: 0, output: SENT, error: "",
    tags: ["user_12345", "gold"], task_version: w.version, sdk_version: "4.9.10", cli_version: "4.9.10", machine: "small-2x", is_test: false,
    is_warm_start: 0, concurrency_key: "", max_duration: null, bulk_action_group_ids: [],
  });
});

it("each end of a run has its name", async ({ rows, ok, plain, failed, canceled, queued }) => {
  const all = await rows("SELECT run_id, status, is_finished, output, error FROM runs ORDER BY triggered_at");
  expect(all).toEqual([
    { run_id: ok, status: "Completed", is_finished: true, output: SENT, error: "" },
    { run_id: plain, status: "Completed", is_finished: true, output: "\"just text\"", error: "" },
    { run_id: failed, status: "Failed", is_finished: true, output: "", error: JSON.stringify({ message: "no such page", name: "TypeError", stackTrace: "TypeError: no such page\n    at run", type: "BUILT_IN_ERROR" }) },
    { run_id: canceled, status: "Canceled", is_finished: true, output: "", error: JSON.stringify({ raw: "Canceled by user", type: "STRING_ERROR" }) },
    { run_id: queued, status: "Queued", is_finished: false, output: "", error: "" },
  ]);
});

const EXAMPLES: [name: string, sql: string][] = [
  ["everything", "SELECT * FROM runs ORDER BY triggered_at LIMIT 10"],
  ["groups", "SELECT task_identifier AS task, count() AS total FROM runs GROUP BY task ORDER BY task"],
  ["equal", "SELECT run_id, task_identifier FROM runs WHERE status = 'Failed'"],
  ["any of them", "SELECT count() AS n FROM runs WHERE status IN ('Failed', 'Crashed')"],
  ["like", "SELECT count() AS n FROM runs WHERE task_identifier LIKE 'email%'"],
  ["like in any case", "SELECT count() AS n FROM runs WHERE task_identifier ILIKE '%REP%'"],
  ["null", "SELECT count() AS n FROM runs WHERE completed_at IS NULL"],
  ["tags", "SELECT countIf(has(tags, 'user_12345')) AS a, countIf(notEmpty(tags)) AS b, countIf(hasAny(tags, array('user_12345', 'user_67890'))) AS c, countIf(indexOf(tags, 'gold') > 0) AS d FROM runs"],
  ["aggregates", "SELECT task_identifier, count() AS total_runs, avg(usage_duration) AS avg_duration_ms, median(usage_duration) AS median_duration_ms, quantile(0.95)(usage_duration) AS p95_duration_ms FROM runs GROUP BY task_identifier ORDER BY task_identifier"],
  ["words", "SELECT lower(status) AS status_lower, upper(status) AS status_upper, concat(task_identifier, '-', status) AS combined, substring(run_id, 1, 4) AS short_id, length(task_identifier) AS name_length FROM runs ORDER BY triggered_at"],
  ["conditions", "SELECT if(status = 'Failed', 1, 0) AS is_failed, multiIf(status = 'Completed', 'ok', status = 'Failed', 'bad', 'other') AS status_category FROM runs ORDER BY triggered_at"],
  ["numbers", "SELECT round(compute_cost, 4) AS cost_rounded, ceil(usage_duration / 1000) AS up, floor(usage_duration / 1000) AS down FROM runs ORDER BY triggered_at"],
  ["one row for each tag", "SELECT tags, length(tags) AS tag_count, arrayJoin(tags) AS individual_tag FROM runs WHERE notEmpty(tags) ORDER BY individual_tag"],
  ["inside the output", "SELECT output.message AS output_message, output.count AS count, output.externalId AS external_id FROM runs WHERE task_identifier = 'email' AND output.externalId = 'something' ORDER BY triggered_at DESC LIMIT 100"],
  ["failed runs", "SELECT task_identifier, run_id, error, error.message FROM runs WHERE status = 'Failed' ORDER BY triggered_at DESC"],
  ["success rate", "SELECT task_identifier, countIf(status = 'Completed') AS completed, countIf(status = 'Failed') AS failed, round(completed / (completed + failed) * 100, 2) AS success_rate_pct FROM runs WHERE status IN ('Completed', 'Failed') GROUP BY task_identifier ORDER BY task_identifier"],
  ["compute over time", "SELECT task_identifier, sum(run_count) AS n FROM (SELECT timeBucket() AS time, task_identifier, count() AS run_count FROM runs WHERE usage_duration IS NOT NULL GROUP BY time, task_identifier) GROUP BY task_identifier ORDER BY task_identifier"],
  ["a query inside", "WITH bad AS (SELECT run_id FROM runs WHERE status = 'Failed') SELECT count() AS n FROM runs WHERE run_id IN (SELECT run_id FROM bad)"],
  ["errors", "SELECT * FROM errors"],
  ["errors a minute", "SELECT task_identifier, error_type, error_message, sum(count) AS n FROM error_occurrences GROUP BY task_identifier, error_type, error_message ORDER BY n"],
];
for (const [name, sql] of EXAMPLES) {
  it(`answers as the original: ${name}`, async ({ answer, ...known }) => {
    // Ids, times and versions differ from one server to the other.
    const names = Object.fromEntries(Object.entries(known).flatMap(([name, id]) => (typeof id === "string" ? [[id, name]] : [])));
    const { status, body } = await answer(sql);
    const said = JSON.stringify(body, (key, value) => (typeof value !== "string" ? value : (names[value] ?? (TIME.test(value) ? "<time>" : /^\d{8}\.\d+$/.test(value) ? "<version>" : value))), 1);
    expect(`${status} ${said}`).toMatchSnapshot();
  });
}

it("says what is wrong with a question", async ({ answer }) => {
  const wrong = [
    "SELEC run_id FROM runs", "SELECT nothing FROM runs", "SELECT * FROM nowhere", "SELECT * FROM task_runs_v2", "DROP TABLE runs", "INSERT INTO runs VALUES (1)",
    "SELECT system('x') FROM runs", "SELECT organization_id FROM runs", "SELECT run_id FROM runs WHERE status = 'Nonsense'", "SELECT sleep(1) FROM runs", "",
    "SELECT run_id, count() FROM runs", "SELECT toDate('x') AS d FROM runs", "SELECT run_id FROM runs; SELECT 1", "SELECT * FROM system.tables", "SELECT * FROM url('http://localhost', CSV, 'a String')",
  ];
  const said = await each(wrong, async (sql) => { const { status, body } = await answer(sql); return [sql, status, body.error?.replace(/'[A-Za-z0-9_-]{20,}'/g, "<id>").replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?/g, "<time>") ?? body.results.length]; });
  expect(said).toMatchSnapshot();
});

it("refuses a body it does not know", async ({ answer }) => {
  const bodies = [{}, { query: 1 }, { query: "SELECT 1", format: "xml" }, { query: "SELECT 1", scope: "world" }, { query: "SELECT 1", period: 7 }];
  expect(await each(bodies, async (body) => { const { status, body: said } = await answer(body); return [status, said]; })).toEqual(bodies.map(() => [400, { error: expect.any(String) }]));
});

it("looks at the last seven days, or at the time it is told", async ({ rows }) => {
  const n = async (more: object, where = "") => (await rows({ query: `SELECT count() AS n FROM runs ${where}`, ...more }))[0]!.n;
  const hour = 3_600_000;
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const times = [{}, { period: "1h" }, { period: "1s" }, { from: at(-hour) }, { from: at(-2 * hour), to: at(-hour) }, { to: at(-hour) }, { from: at(-hour), to: at(hour) }, { from: String(Date.now() - hour) }, { period: "nonsense" }];
  expect(await each(times, (time) => n(time))).toEqual([5, 5, 0, 5, 0, 0, 5, 5, 5]);
  // A question that names the time itself is left with it.
  expect(await n({ period: "1s" }, "WHERE triggered_at > now() - INTERVAL 1 HOUR")).toBe(5);
});

it("gives CSV", async ({ answer, ok, failed }) => {
  const { body } = await answer({ query: "SELECT run_id, task_identifier, tags, error.message AS said, status = 'Failed' AS bad, usage_duration / 2 AS half, completed_at IS NULL AS open FROM runs WHERE notEmpty(tags) ORDER BY triggered_at", format: "csv" });
  expect(body.format).toBe("csv");
  expect(body.results.replace(ok, "<ok>").replace(failed, "<failed>")).toMatchSnapshot();
});

it("the SDK asks", async ({ w, ok }) => {
  const { results, format } = await inside(w, () => query.execute("SELECT run_id FROM runs WHERE status = 'Completed' ORDER BY triggered_at LIMIT 1", { period: "1h" }));
  expect({ results, format }).toEqual({ results: [{ run_id: ok }], format: "json" });
});

it("a wider scope reads the same environment with a key, and nothing with a public token", async ({ w, rows, answer }) => {
  const question = "SELECT count() AS n FROM runs";
  for (const scope of ["environment", "project", "organization"]) expect(await rows({ query: question, scope })).toEqual([{ n: 5 }]);
  const token = async (...scopes: string[]) => (await must(call("POST", "/api/v1/auth/public-tokens", w.key, { scopes }))).token as string;
  const as = async (scopes: string[], body: object | string) => { const { status, body: said } = await ask(await token(...scopes), body); return [status, said]; };
  const both = "SELECT count() AS n FROM runs WHERE task_identifier IN (SELECT task_identifier FROM errors)";
  const asked: [string[], object | string][] = [
    [["read:query"], question], [["read:query:runs"], question], [["read:query:metrics"], question], [["read:runs"], question], [["read:query:runs"], both],
    [["read:query:runs", "read:query:errors"], both], [["read:query:runs"], "nonsense"], [["read:query:runs"], "SELECT 1 AS n"],
    [["read:query"], { query: question, scope: "project" }], [["read:all"], question], [[], question],
  ];
  expect(await each(asked, ([scopes, body]) => as(scopes, body))).toMatchSnapshot();
  expect((await answer("SELECT 1 AS n")).body).toEqual({ format: "json", results: [{ n: 1 }] });
});

test("another environment sees none of it", async () => {
  await example();
  const other = await startWorker([]);
  expect((await ask(other.key, "SELECT count() AS n FROM runs")).body.results).toEqual([{ n: 0 }]);
  expect((await ask("tr_dev_wrong", "SELECT 1")).status).toBe(401);
}, 60_000);

it("says which tables there are", async ({ w }) => {
  const { status, body } = await call("GET", "/api/v1/query/schema", w.key);
  expect(status).toBe(200);
  expect(body.tables.map((t: any) => `${t.name} ${t.timeColumn}: ${t.columns.map((c: any) => c.name).join(" ")}`)).toMatchSnapshot();
  expect(new Bun.CryptoHasher("sha256").update(JSON.stringify(body)).digest("hex")).toMatchSnapshot();
});

it("answers three questions at a time", async ({ answer }) => {
  const all = await Promise.all(Array.from({ length: 12 }, () => answer("SELECT count() AS n FROM runs CROSS JOIN runs AS b")));
  const refused = all.filter(({ status }) => status !== 200);
  expect(refused.length).toBeGreaterThan(0);
  for (const { status, body } of refused) expect({ status, body }).toEqual({ status: 429, body: { error: "You've exceeded your query concurrency of 3 for this project. Please try again later." } });
});
