// A page of a list reads what it shows, and not all there is: the plans Postgres makes for the queries of the lists, with the
// parameters unknown, as it plans what a server asks again and again.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rules } from "./rules.ts";

// Of a few thousand small rows, Postgres reads all: it costs no more.
const MANY = 30_000;
let db: SQL;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await rules(/^\d+_.*(?<!\.sqlite)\.sql$/));
  await db.unsafe(`
    INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed, max_concurrency) VALUES ('env', 'org', 'p', 'prod', 'PRODUCTION', 'env', 'sealed', 1000);
    INSERT INTO workers (id, environment_id, version, content_hash, sdk_version, cli_version, queues) VALUES ('w', 'env', '1', 'h', '4', '4', '{task/a}');
    INSERT INTO worker_tasks (worker_id, task, file_path, queue, trigger_source) VALUES ('w', 'a', 'a.ts', 'task/a', 'STANDARD');
    UPDATE environments SET current_worker_id = 'w' WHERE id = 'env';
    SELECT count(*) FROM start_runs('env', NULL, (SELECT jsonb_agg(jsonb_build_object('index', i, 'id', 'run_' || i, 'task', 'a', 'payload', '1', 'payloadType', 'application/json',
      'metadataType', 'application/json', 'tags', '[]'::jsonb, 'priorityMs', 0, 'isTest', false, 'limits', NULL)) FROM generate_series(1, 5000) i));
    INSERT INTO waitpoints (id, environment_id, type, created_at) SELECT 'waitpoint_' || i, 'env', 'MANUAL', now() - i * interval '1 second' FROM generate_series(1, ${MANY}) i;
    INSERT INTO batches (id, environment_id, status, run_count, open_count, created_at) SELECT 'batch_' || i, 'env', 'COMPLETED', 1, 0, now() - i * interval '1 second' FROM generate_series(1, ${MANY}) i;
    INSERT INTO run_events (environment_id, trace_id, span_id, parent_id, run_id, kind, level, message, started_ns, duration_ns, is_partial, is_error)
      SELECT environment_id, trace_id, 'attempt', span_id, id, 'INTERNAL', 'TRACE', 'Attempt 1', 1, 1, false, false FROM runs;
    ANALYZE`);
}, 60_000);
afterAll(() => close());

/** How many rows a query read of a table, whatever for. */
async function read(file: string, table: string, given: Record<string, string>) {
  const names: string[] = [];
  const text = readFileSync(join(import.meta.dir, `../queries/${file}.sql`), "utf8").replace(/--.*$/gm, "").replace(/(?<!:):([a-zA-Z]+)/g, (_, name: string) => {
    if (!names.includes(name)) names.push(name);
    return `$${names.indexOf(name) + 1}`;
  });
  const values = names.map((name) => (name in given ? `'${given[name]!.replaceAll("'", "''")}'` : "NULL")).join(", ");
  const plan = await db.begin(async (tx) => {
    await tx.unsafe("SET LOCAL plan_cache_mode = force_generic_plan");
    await tx.unsafe(`PREPARE asked AS ${text}`);
    const [row] = await tx.unsafe(`EXPLAIN (ANALYZE, FORMAT JSON) EXECUTE asked (${values})`);
    await tx.unsafe("DEALLOCATE asked");
    return row["QUERY PLAN"];
  });
  let rows = 0;
  const walk = (node: any) => {
    if (node["Relation Name"] === table) rows += (node["Actual Rows"] + (node["Rows Removed by Filter"] ?? 0)) * node["Actual Loops"];
    for (const inner of node.Plans ?? []) walk(inner);
  };
  walk((typeof plan === "string" ? JSON.parse(plan) : plan)[0].Plan);
  return rows;
}

const runs = { environmentId: "env", from: "2020-01-01", size: "25", version: "2025-07-16", applied: "{}" };
const lists: [file: string, table: string, given: Record<string, string>][] = [
  ["runs/list", "runs", { ...runs, backward: "false" }],
  ["runs/list", "runs", { ...runs, backward: "false", statuses: '["QUEUED"]' }],
  ["runs/list", "runs", { ...runs, backward: "true", cursorAt: "2020-01-01", cursorId: "run_1" }],
  ["waitpoints/list", "waitpoints", { environmentId: "env", asked: '{"page[size]": 25}', origin: "http://x", scopes: "[]" }],
  ["waitpoints/list", "waitpoints", { environmentId: "env", asked: '{"page[size]": 25, "page[before]": "2000"}', origin: "http://x", scopes: "[]" }],
  ["dashboard/tokens", "waitpoints", { environmentId: "env", asked: "{}", origin: "http://x" }],
  ["dashboard/batches", "batches", { environmentId: "env", asked: "{}", userId: "me" }],
];
test.each(lists)("a page of %s reads little of %s", async (file, table, given) => {
  const rows = await read(file, table, given);
  expect(rows).toBeGreaterThan(24);
  expect(rows).toBeLessThan(200);
});

// A span is found by its trace: nothing of the other runs there are.
const traces: [file: string, given: Record<string, string>][] = [
  ["traces/get", {}],
  ["traces/events", {}],
  ["traces/page", { size: "100" }],
  ["traces/span", { spanId: "attempt" }],
  ["dashboard/span", { spanId: "attempt", userId: "me" }],
  ["dashboard/run", { userId: "me" }],
  ["mcp/run-spans", {}],
];
test.each(traces)("%s reads one trace", async (file, given) => {
  for (const table of ["runs", "run_events_other"]) expect(await read(file, table, { id: "run_1", environmentId: "env", ...given })).toBeLessThan(100);
});
