// Kills the server again and again while a worker runs tasks, then counts: every accepted run must exist once and end once.
// It starts its own server, so stop the one on port 3000 first; the account of `account.ts` must be in the database.
//   TARGET=blok DATABASE_URL=postgres://postgres@localhost/trigger_on_blok bun contract/crash.ts
import { SQL } from "bun";
import { join } from "node:path";
import { startWorker, type Taken } from "./worker.ts";

const DATABASE = process.env.DATABASE_URL ?? "postgres://postgres@localhost/trigger_on_blok";
const [RUNS, KILLS] = [1500, 8];
const db = new SQL(DATABASE);
const origin = "http://localhost:3000";

async function startServer() {
  const server = Bun.spawn(["blokctl", "dev", "--port", "3000", "--workers", "--db", DATABASE], {
    cwd: join(import.meta.dir, ".."), env: { ...process.env, BLOK_PUBLIC_APP_URL: origin }, stdout: "ignore", stderr: "ignore",
  });
  for (let i = 0; i < 200; i += 1) {
    if (await fetch(`${origin}/ready`).then((r) => r.ok, () => false)) return server;
    await Bun.sleep(100);
  }
  throw new Error("the server did not start");
}
let interrupted = 0;
/** Calls until it is answered, as the SDK and the CLI do. */
async function insist<T>(call: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await call();
    } catch {
      interrupted += 1;
      await Bun.sleep(100);
    }
  }
}

let server = await startServer();
const worker = await startWorker([{ id: "a", retry: { maxAttempts: 10 } }]);
const accepted = new Set<string>();
const triggers = Array.from({ length: RUNS }, async (_, i) => {
  await Bun.sleep(i * 8);
  accepted.add(await insist(() => worker.trigger("a", { idempotencyKey: `key-${i}` })));
});

let working = true;
const execute = async ({ run, snapshot }: Taken) => {
  const started = await insist(() => worker.start(run.friendlyId, snapshot.friendlyId));
  // A start whose answer was lost is refused the second time: the run comes back when its worker is found silent.
  if (started.status === 200) await insist(() => worker.done(run.friendlyId, started.body.snapshot.friendlyId));
};
const taking = (async () => {
  while (working) {
    const taken = await insist(() => worker.takeAll());
    void Promise.all(taken.map(execute));
    await Bun.sleep(100);
  }
})();

for (let i = 0; i < KILLS; i += 1) {
  await Bun.sleep(1500);
  server.kill("SIGKILL");
  await server.exited;
  server = await startServer();
}
await Promise.all(triggers);
await Bun.sleep(3000);

// What the crashes cut off would wait a minute or five for the clock; say its time has come.
const count = async () => (await db`SELECT count(*)::int AS n FROM runs WHERE id IN ${db([...accepted])} AND execution_status <> 'FINISHED'`)[0].n as number;
const cut = await count();
for (let i = 0; i < 30 && (await count()) > 0; i += 1) {
  await db`UPDATE runs SET due_at = now() WHERE id IN ${db([...accepted])} AND execution_status IN ('PENDING_EXECUTING', 'EXECUTING') AND updated_at < now() - interval '2 seconds'`;
  await Bun.sleep(1000);
}
working = false;
await taking;

const environment = (await db`SELECT environment_id AS id FROM runs WHERE id = ${[...accepted][0]!}`)[0].id as string;
const rows = await db`SELECT r.id, r.status, (SELECT count(*)::int FROM run_snapshots s WHERE s.run_id = r.id AND s.execution_status = 'FINISHED') AS ends FROM runs r WHERE environment_id = ${environment}`;
const by = Object.fromEntries(Map.groupBy(rows, (row: { status: string }) => row.status).entries().map(([status, list]) => [status, list.length]));
console.log({ asked: RUNS, accepted: accepted.size, stored: rows.length, interruptedCalls: interrupted, cutOffByACrash: cut, ...by });
const wrong = rows.length !== RUNS || accepted.size !== RUNS || rows.some((row: { ends: number }) => row.ends !== 1);
console.log(wrong ? "FAIL: a run is missing, doubled or did not end once" : "OK: every run exists once and ended once");
server.kill("SIGKILL");
await db.close();
process.exit(wrong ? 1 : 0);
