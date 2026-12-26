// The rules of migrations/0113 to 0115 that a browser does not see: what is kept once, whose it is, and pages that turn both ways.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/\.sql$/));
  await db.unsafe(`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) SELECT e, 'org', 'p', e, 'PRODUCTION', e, 'sealed', 1000 FROM unnest('{prod,other}'::text[]) e;
    INSERT INTO organizations (id, slug, title) VALUES ('org2', 'rival', 'Rival');
    INSERT INTO blok_auth_users (id, email, password_hash, adapter, created_at) SELECT p, p || '@example.com', '', 'sql', '2026-01-01T00:00:00Z' FROM unnest('{ana,bia}'::text[]) p`);
}, 60_000);
afterAll(() => close());

const call = (spanId: string, more: object = {}) => ({
  traceId: "t1", spanId, parentId: null, runId: "run_a", kind: "INTERNAL", level: "TRACE", message: "ai", startedNs: 1_766_600_000_000_000_000, durationNs: 2_000_000_000, isPartial: false, isError: false, attempt: 1, properties: {}, style: {}, events: [],
  llm: { gen_ai_system: "openai", response_model: "gpt-4o", operation_id: "", finish_reason: "stop", prompt_slug: "", prompt_version: 0, input_tokens: 10, output_tokens: 5, total_tokens: 15, usage_details: { input_cached_tokens: 4 }, total_cost: 0.5, cost_details: {}, ms_to_first_chunk: 0, tokens_per_second: 0, metadata: { team: "own" } }, ...more,
});
const store = async (spans: object[]) => (await db`SELECT store_run_events(${JSON.stringify(spans)}::text::json) AS n`)[0].n;

test("a call to a model counts once, and keeps a year", async () => {
  await db`INSERT INTO runs ${db({ id: "run_a", environment_id: "prod", task: "ask", execution_status: "QUEUED", status: "QUEUED", note: "made", payload: "{}", payload_type: "application/json", queue: "task/ask", trigger_function: "trigger", max_attempts: 3, trace_id: "t1", ready_at: new Date() })}`;
  expect(await store([call("s1"), call("s2", { llm: null }), call("s3", { runId: "run_b" })])).toBe(2);
  await store([call("s1")]);
  expect(await db`SELECT span_id, task, CAST(cached_tokens AS integer) AS cached, cost, duration_ms AS ms FROM llm_calls`).toEqual([{ span_id: "s1", task: "ask", cached: 4, cost: 0.5, ms: 2000 }]);
  await store([call("old", { startedNs: (Date.now() - 366 * 86_400_000) * 1e6 }), call("new", { startedNs: Date.now() * 1e6 })]);
  await db`UPDATE llm_calls SET started_at = now() WHERE span_id = 's1'`;
  expect((await db`SELECT keep_llm_calls(100) AS n`)[0].n).toBe(1);
  expect((await db`SELECT span_id FROM llm_calls ORDER BY span_id`).map((r: { span_id: string }) => r.span_id)).toEqual(["new", "s1"]);
});

test("a question asked twice in a row is kept once for each person", async () => {
  const ask = async (person: string, query: string, more: object = {}) => (await db`SELECT keep_question('prod', ${person}, ${{ query, ...more }}::jsonb) AS id`)[0].id;
  const first = await ask("ana", "SELECT 1");
  expect(await ask("ana", "SELECT 1")).toBe(first);
  expect(await ask("bia", "SELECT 1")).not.toBe(first);
  expect(await ask("ana", "SELECT 1", { period: "1d" })).not.toBe(first);
  // Something else was asked between the two.
  expect(await ask("ana", "SELECT 1")).not.toBe(first);
  const history = async (org: string) => (await db`SELECT question_history(${org}) AS h`)[0].h;
  expect((await history("org")).map((q: { filterPeriod: string }) => q.filterPeriod)).toEqual(["7d", "1d", "7d", "7d"]);
  expect(await history("org2")).toEqual([]);
});

test("a dashboard is changed by its organization only, and takes the favorite that led to it along", async () => {
  const widget = (id: string, y: number) => ({ id, title: id.toUpperCase(), query: "SELECT 1", display: { type: "title" }, position: { x: 0, y, w: 6, h: 4 } });
  const [{ id }] = await db`INSERT INTO query_dashboards (id, organization_id, project_id, title, widgets) VALUES ('d1', 'org', 'p', 'Mine', ${[widget("a", 0), widget("b", 4)]}::jsonb) RETURNING id`;
  const change = async (asked: object, org = "org", checked: object | null = null) => (await db`SELECT change_dashboard_widgets(${org}, ${id}, ${asked}::jsonb, ${checked}::jsonb) AS d`)[0].d;
  const widgets = async () => (await db`SELECT widgets FROM query_dashboards WHERE id = ${id}`)[0].widgets as ReturnType<typeof widget>[];
  expect((await change({ action: "delete", widgetId: "a" }, "org2")).problem).toBe("not_found");
  expect((await change({ action: "rename", widgetId: "z", title: "Z" })).message).toBe("Widget not found");
  expect((await change({ action: "add", widgetId: "a" }, "org", widget("a", 0))).problem).toBe("conflict");
  expect(await change({ action: "duplicate", widgetId: "a", newId: "c" })).toEqual({ success: true, duplicatedTitle: "A" });
  expect((await widgets()).map((w) => [w.id, w.title, w.position.y])).toEqual([["a", "A", 0], ["b", "B", 4], ["c", "A (Copy)", 8]]);
  await db`INSERT INTO dashboard_people (user_id, preferences) VALUES ('ana', ${{ sideMenu: { favorites: [{ url: "/x/dashboards/custom/d1?a=1" }, { url: "/x/dashboards/custom/d10" }] } }}::jsonb)`;
  const drop = async (org: string) => (await db`SELECT delete_dashboard(${org}, ${id}, 'ana') AS t`)[0].t;
  expect(await drop("org2")).toBeNull();
  expect(await drop("org")).toBe("Mine");
  expect((await db`SELECT preferences -> 'sideMenu' -> 'favorites' AS f FROM dashboard_people WHERE user_id = 'ana'`)[0].f).toEqual([{ url: "/x/dashboards/custom/d10" }]);
});

/** Addresses of webhooks, and events that came to the first. */
async function addresses(environment: string, names: string[], many = 0) {
  const list = names.map((n) => ({ id: n, source: "custom", targets: [{ type: "task", id: `on-${n}`, taskId: `on-${n}` }], verifier: {}, metadata: {}, secretProvisioning: "either" }));
  const worker = `w_${environment}`;
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, webhooks) VALUES (${worker}, ${environment}, ${worker}, ${worker}, '4.9.10', ${JSON.stringify(list)}::text::json)`;
  await db`SELECT sync_webhooks(${environment}, ${worker})`;
  const ids = (await db`SELECT id FROM webhook_endpoints WHERE environment_id = ${environment} ORDER BY declared_id COLLATE "C"`).map((e: { id: string }) => e.id) as string[];
  for (let n = 1; n <= many; n += 1) {
    const came = { id: `whd_${environment}${n}`, key: `k${n}`, externalId: `evt_${n}`, gate: `k${n}`, isTest: n % 2 === 0, event: {}, headers: {}, bodyHash: "", endpoint: { id: ids[0] }, targets: [], hadWaiters: false, wanted: [], passing: [], status: 200, accepted: "delivery" };
    await db`SELECT take_webhook(${ids[0]!}, ${JSON.stringify(came)}::text::json, NULL)`;
  }
  return ids;
}

test("the pages of webhooks turn both ways, and show only their environment", async () => {
  const [shop] = await addresses("prod", ["a", "b", "c", "d", "e"], 5);
  const [theirs] = await addresses("other", ["a"], 1);
  const names = async (asked: object) => {
    const { p } = (await db`SELECT webhooks_page('prod', ${asked}::jsonb, 'http://x', 2) AS p`)[0];
    return [p.endpoints.map((e: { declaredId: string }) => e.declaredId).join(""), p.pagination.previous ?? null, p.pagination.next ?? null];
  };
  expect(await names({})).toEqual(["ab", null, "b"]);
  expect(await names({ cursor: "b" })).toEqual(["cd", "c", "d"]);
  expect(await names({ cursor: "d" })).toEqual(["e", "e", null]);
  expect(await names({ cursor: "e", direction: "backward" })).toEqual(["cd", "c", "d"]);
  expect(await names({ cursor: "c", direction: "backward" })).toEqual(["ab", null, "b"]);
  const events = async (asked: object, ids = [shop!]) => {
    const { p } = (await db`SELECT deliveries_page('prod', ${db.array(ids, "text")}, ${asked}::jsonb, 2) AS p`)[0];
    return [p.deliveries.map((d: { id: string }) => d.id.at(-1)).join(""), p.pagination.previous ?? null, p.pagination.next ?? null];
  };
  expect(await events({})).toEqual(["54", null, "whd_prod4"]);
  expect(await events({ cursor: "whd_prod4" })).toEqual(["32", "whd_prod3", "whd_prod2"]);
  expect(await events({ cursor: "whd_prod3", direction: "backward" })).toEqual(["54", null, "whd_prod4"]);
  expect(await events({ mode: "test" })).toEqual(["42", null, null]);
  expect(await events({ deliveryId: "evt_3" })).toEqual(["3", null, null]);
  // A cursor belongs to the list, not to the other tabs; the events of another environment are nobody's here.
  expect((await events({ tab: "settings", cursor: "whd_prod4" }))[0]).toBe("54");
  expect((await events({}, [theirs!]))[0]).toBe("");
});

test("a secret that is cleared leaves nothing of itself", async () => {
  const [{ id }] = await db`SELECT id FROM webhook_endpoints WHERE environment_id = 'prod' LIMIT 1`;
  await db`UPDATE webhook_endpoints SET secret_sealed = 's', secret_mark = 'm', previous_sealed = 'p', previous_until = now(), captured_at = now() WHERE id = ${id}`;
  const now = async () => (await db`SELECT secret_sealed AS secret, previous_sealed AS previous, captured_at IS NOT NULL AS shown, verify_token_sealed AS token, secret_mark AS mark FROM webhook_endpoints WHERE id = ${id}`)[0];
  await db`SELECT change_webhook_secret(${id}, 'hide-captured-secret', NULL)`;
  expect(await now()).toEqual({ secret: "s", previous: "p", shown: false, token: null, mark: "m" });
  await db`SELECT change_webhook_secret(${id}, 'generate-verify-token', 't')`;
  await db`SELECT change_webhook_secret(${id}, 'clear-secret', NULL)`;
  expect(await now()).toEqual({ secret: null, previous: null, shown: false, token: "t", mark: null });
});

test("a page of logs reads so many rows at most, and the next goes on after the last it read", async () => {
  const start = (Date.now() - 60_000) * 1e6;
  await db`INSERT INTO runs ${db({ id: "run_l", environment_id: "other", task: "talk", execution_status: "FINISHED", status: "COMPLETED", note: "made", payload: "{}", payload_type: "application/json", queue: "task/talk", trigger_function: "trigger", max_attempts: 3, trace_id: "tl", span_id: "root", finished_at: new Date() })}`;
  // Four end at the same moment, so only their ids tell them apart.
  const line = (n: number) => ({ traceId: "tl", spanId: `s${n}`, parentId: "root", runId: "run_l", kind: "INTERNAL", level: n % 5 ? "INFO" : "ERROR", message: `line ${n}`, startedNs: start + Math.floor(n / 4) * 1e6, durationNs: 0, isPartial: false, isError: n % 5 === 0, attempt: 1, properties: {}, style: {}, events: null });
  await store([...Array.from({ length: 20 }, (_, n) => line(n)), { ...line(20), isPartial: true }]);
  const page = async (asked: object, most: number, environment = "other") => (await db`SELECT logs_page(${environment}, ${asked}::jsonb, ${most}) AS p`)[0].p;
  async function all(asked: object, most: number) {
    const said: string[] = [];
    let turns = 0;
    for (let cursor: string | undefined; ; turns += 1) {
      const { logs, pagination, searchProgress } = await page({ ...asked, ...(cursor && { cursor }) }, most);
      said.push(...logs.map((log: { message: string }) => log.message));
      expect(searchProgress.complete).toBe(!pagination.next);
      cursor = pagination.next;
      if (!cursor) return { said, turns: turns + 1 };
    }
  }
  const whole = (await all({}, 1000)).said;
  expect(whole).toHaveLength(21);
  expect(whole[0]).toBe("talk");
  for (const [size, most] of [[3, 1000], [50, 5], [2, 7]] as const) expect((await all({ pageSize: String(size) }, most)).said).toEqual(whole);
  // Nothing matches in most of what is read, and yet each page tells where to go on.
  expect(await all({ levels: "ERROR" }, 3)).toEqual({ said: whole.filter((text) => ["line 0", "line 5", "line 10", "line 15"].includes(text)), turns: 8 });
  expect((await page({}, 1000, "prod")).logs.some((log: { runId: string }) => log.runId === "run_l")).toBe(false);
});

test("the page of a buffered task counts its runs by key and by size", async () => {
  await db`INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, cli_version) VALUES ('w1', 'prod', '20260101.1', 'h', '4.9.10', '4.9.10')`;
  await db`INSERT INTO worker_tasks (worker_id, task, file_path, queue, trigger_source, buffer) VALUES ('w1', 'mail', 'a.ts', 'task/mail', 'BUFFERED', '{"maxItems": 25, "maxDelay": "5s"}')`;
  await db`UPDATE environments SET current_worker_id = 'w1' WHERE id = 'prod'`;
  const add = (n: number, task: string, buffer: object | null) =>
    db`INSERT INTO runs ${db({ id: `run_${task}_${n}`, environment_id: "prod", task, execution_status: "QUEUED", status: "QUEUED", note: "made", payload: "{}", payload_type: "application/json", queue: `task/${task}`, trigger_function: "trigger", max_attempts: 3, buffer, ready_at: new Date() })}`;
  // Ten keys with a run each, one of them with two, then a window with no key and a run no window made.
  const windows = [...Array.from({ length: 10 }, (_, i) => ({ bufferKey: `k${i}`, itemCount: i + 1 })), { bufferKey: "k9", itemCount: 25 }, { itemCount: 24 }];
  for (const [n, window] of windows.entries()) await add(n, "mail", window);
  await add(99, "mail", null);
  const shown = async (asked: object) => (await db`SELECT buffered_page('prod', 'mail', ${asked}::jsonb) AS p`)[0].p;
  const { runsActivity, windowStats, runSizes, bufferConfig } = await shown({});
  expect(bufferConfig).toEqual({ maxItems: 25, maxDelay: "5s" });
  expect(runsActivity.series.map((s: { bufferKey?: string; key: string; runs: number }) => [s.key, s.bufferKey, s.runs])).toEqual([
    ["key0", "k9", 2], ...Array.from({ length: 7 }, (_, i) => [`key${i + 1}`, `k${i}`, 1]), ["other", undefined, 2], ["none", undefined, 2]]);
  const { bucket, ...last } = runsActivity.data.at(-1);
  expect(last).toEqual({ key0: 2, key1: 1, key2: 1, key3: 1, key4: 1, key5: 1, key6: 1, key7: 1, other: 2, none: 2 });
  expect(runsActivity.data[0]).toMatchObject({ key0: 0, none: 0 });
  // The items of a run no window made are one.
  expect(windowStats).toEqual({ items: 55 + 25 + 24 + 1, runs: 13, median: 6 });
  expect(runSizes.buckets.map((b: { from: number; to: number; runs: number }) => [b.from, b.to, b.runs])).toEqual([[1, 3, 4], [4, 6, 3], [7, 9, 3], [10, 12, 1], [13, 15, 0], [16, 18, 0], [19, 21, 0], [22, 24, 1], [25, 25, 1]]);
  const one = await shown({ bufferKey: "k9" });
  expect([one.runsActivity.series, one.windowStats]).toEqual([[{ key: "runs", runs: 2 }], { items: 35, runs: 2, median: 10 }]);
  expect((await shown({ bufferKey: "nobody" })).windowStats).toEqual({ items: 0, runs: 0, median: 0 });
});
