// The rules of migrations/0019: whose spans are kept, for how long, and what the server writes when a worker is lost.
//   TEST_DATABASE=postgres://postgres@127.0.0.1:5499/postgres bun test tests
import type { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rules } from "./rules.ts";

let db: SQL;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await rules(/^(0007|0008|0009|0010|0011|0013|0014|0015|0016|0019|0020|0023|0025|0032)/));
  await db`INSERT INTO environments (id, organization_id, project_id, slug, type, api_key_hash, api_key_sealed) VALUES ('env', 'org', 'p', 'prod', 'PRODUCTION', 'h', 'sealed')`;
  await db`SELECT register_worker('env', '{"contentHash": "a", "packageVersion": "4.9.10"}'::jsonb, '[{"id": "a", "filePath": "a.ts", "queue": "task/a", "triggerSource": "STANDARD"}]'::jsonb, '[]'::jsonb)`;
});
afterAll(() => close());

async function run(id: string, parent: string | null = null) {
  await db`INSERT INTO runs (id, environment_id, task, execution_status, status, note, payload_type, queue, trigger_function, max_attempts, ready_at, parent_id, depth)
    VALUES (${id}, 'env', 'a', 'QUEUED', 'PENDING', 'made', 'application/json', 'task/a', 'trigger', 3, now(), ${parent}, ${parent ? 1 : 0})`;
  return (await db`SELECT trace_id AS trace, span_id AS span FROM runs WHERE id = ${id}`)[0] as { trace: string; span: string };
}
const span = (runId: string, traceId: string, message: string) => ({
  traceId, spanId: "aaaaaaaaaaaaaaaa", parentId: null, runId, kind: "INTERNAL", level: "TRACE", message, startedNs: 1, durationNs: 1, isPartial: false, isError: false, attempt: 1, properties: null, style: null, events: null,
});

test("a span is kept only when it names a run and the trace of that run", async () => {
  const [mine, other] = [await run("run_mine"), await run("run_other")];
  const rows = [span("run_mine", mine.trace, "mine"), span("run_mine", other.trace, "another trace"), span("run_nope", mine.trace, "no run")];
  expect((await db`SELECT store_run_events(${JSON.stringify(rows)}::text::json) AS kept`)[0].kept).toBe(1);
  expect((await db`SELECT message, environment_id FROM run_events`).map((row: object) => ({ ...row }))).toEqual([{ message: "mine", environment_id: "env" }]);
});

test("an attempt whose worker went silent is written down, with the wait before the next", async () => {
  const { trace, span: root } = await run("run_lost");
  for (const state of ["PENDING_EXECUTING", "EXECUTING"]) await db`UPDATE runs SET snapshot_id = DEFAULT, execution_status = ${state}, status = 'EXECUTING', attempt = 1 WHERE id = 'run_lost'`;
  await db`UPDATE runs SET due_at = now() - interval '1 second' WHERE id = 'run_lost'`;
  await db`SELECT advance_time(1000)`;
  const kept = await db`SELECT message, parent_id, events #>> '{0,name}' AS event, events #>> '{0,error,code}' AS code FROM run_events WHERE trace_id = ${trace} ORDER BY message`;
  expect(kept.map((row: object) => ({ ...row }))).toContainEqual({ message: "a", parent_id: null, event: "attempt_failed", code: "TASK_RUN_STALLED_EXECUTING" });
  for (const { message, parent_id } of kept) if (message.startsWith("Retry #")) expect(parent_id).toBe(root);
});

test("a run is within itself and those above it, never the other way", async () => {
  await run("run_top");
  await run("run_below", "run_top");
  const within = async (one: string, other: string) => (await db`SELECT run_is_within(${one}, ${other}) AS yes`)[0].yes;
  expect(await Promise.all([within("run_top", "run_top"), within("run_below", "run_top"), within("run_top", "run_below")])).toEqual([true, true, false]);
});

test("events go by whole days once past the time kept", async () => {
  const tables = async () => (await db`SELECT inhrelid::regclass::text AS name FROM pg_inherits WHERE inhparent = 'run_events'::regclass ORDER BY 1`).map(({ name }: { name: string }) => name);
  const day = (await db`SELECT to_char((now() AT TIME ZONE 'UTC')::date - 9, 'YYYYMMDD') AS day, (now() AT TIME ZONE 'UTC')::date - 9 AS old`)[0].day as string;
  const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`;
  await db.unsafe(`CREATE TABLE run_events_${day} PARTITION OF run_events FOR VALUES FROM ('${iso} 00:00:00+00') TO ('${iso} 24:00:00+00')`);
  expect(await tables()).toHaveLength(5);
  expect((await db`SELECT keep_run_events(9) AS dropped`)[0].dropped).toBe(0);
  expect((await db`SELECT keep_run_events(7) AS dropped`)[0].dropped).toBe(1);
  expect(await tables()).toHaveLength(4);
  expect((await db`SELECT CAST(count(*) AS integer) AS kept FROM run_events`)[0].kept).toBeGreaterThan(0);
});
