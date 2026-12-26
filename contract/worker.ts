// A worker that speaks the engine's protocol by hand, so a test decides what it does and when: take a run, start it, end it,
// go silent. Every worker has a project of its own, so tests run side by side.
import { account } from "./target.ts";

const a = account();

export type Answer = { status: number; body: any };
export type Task = { id: string; retry?: object; queue?: { name: string; concurrencyLimit?: number }; ttl?: string; maxDuration?: number; triggerSource?: string; machine?: { preset: string }; concurrency?: { inline?: { perKey?: number; total?: number }; limits?: string[] }; buffer?: { maxItems: number; maxDelay: string }; schedule?: { cron: string; timezone: string; window?: string; environments?: string[] } };
export type Taken = { run: { friendlyId: string; attemptNumber: number }; snapshot: { friendlyId: string }; backgroundWorker: { version: string } };

export async function call(method: string, path: string, key: string, body?: unknown, more: Record<string, string> = {}): Promise<Answer> {
  const res = await fetch(new URL(path, a.url), {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-trigger-api-version": "2025-07-16", ...more },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export async function must(answer: Promise<Answer>) {
  const { status, body } = await answer;
  if (status >= 300) throw new Error(`answered ${status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

// A person may make 25 organizations through the API, and each holds 10 projects.
let made = 0;
let org: Promise<{ slug: string }>;
function organization() {
  if (made++ % 10 === 0) org = must(call("POST", "/api/v1/orgs", a.pat, { title: `Workers ${crypto.randomUUID().slice(0, 8)}` }));
  return org;
}

export async function newProject(title: string) {
  const { slug } = await organization();
  const { externalRef } = await must(call("POST", `/api/v1/orgs/${slug}/projects`, a.pat, { name: `${title} ${crypto.randomUUID().slice(0, 8)}` }));
  return { projectRef: externalRef as string, pat: a.pat };
}

/** Polls a value until it is as wanted. */
export async function until<T>(read: () => Promise<T>, wanted: (value: T) => boolean, withinMs = 15_000): Promise<T> {
  const end = Date.now() + withinMs;
  for (;;) {
    const value = await read();
    if (wanted(value)) return value;
    if (Date.now() > end) throw new Error(`still ${JSON.stringify(value).slice(0, 400)} after ${withinMs} ms`);
    await Bun.sleep(100);
  }
}

// What the CLI of this release says it can do.
const START = { isWarmStart: false, supportsRunTokenRefresh: true, supportsRootKeyFreeExecution: true, requestDevRunToken: true, supportsTelemetryTokenRefresh: true };

export async function startWorker(tasks: Task[]) {
  const { projectRef } = await newProject("Worker");
  // The CLI works with a key of its own, and the code outside with the environment's.
  const { apiKey: cli } = await must(call("POST", `/api/v1/projects/${projectRef}/dev-worker-session`, a.pat));
  const { apiKey: key } = await must(call("GET", `/api/v1/projects/${projectRef}/dev`, a.pat));
  const waiting: Taken[] = [];
  let version = "";

  const worker = {
    key,
    projectRef,
    call: (method: string, path: string, body?: unknown) => call(method, path, path.startsWith("/engine/v1/dev") ? cli : key, body),
    get version() {
      return version;
    },
    /** Says what the code holds; the same `contentHash` is the same code. */
    async register(list: Task[], contentHash: string = crypto.randomUUID(), more: object = {}) {
      const made = await must(worker.offer(list, contentHash, more));
      version = made.version;
      return made as { id: string; version: string };
    },
    offer(list: Task[], contentHash: string = crypto.randomUUID(), more: object = {}) {
      const metadata = {
        packageVersion: "4.9.10",
        cliPackageVersion: "4.9.10",
        contentHash,
        sourceFiles: [],
        queues: [],
        tasks: list.map((task) => ({ filePath: "src/tasks.ts", entryPoint: "src/tasks.mjs", retry: { maxAttempts: 3 }, ...task })),
        ...more,
      };
      return call("POST", `/api/v1/projects/${projectRef}/background-workers`, cli, { localOnly: true, engine: "V2", supportsLazyAttempts: true, metadata });
    },
    trigger: async (task: string, options: object = {}, payload: unknown = {}) =>
      (await must(call("POST", `/api/v1/tasks/${task}/trigger`, key, { payload, options }))).id as string,
    read: async (id: string) => (await must(call("GET", `/api/v3/runs/${id}`, key))) as any,
    /** Everything ready now, one or more to a call. */
    async takeAll(): Promise<Taken[]> {
      const all: Taken[] = [];
      for (;;) {
        const { dequeuedMessages } = await must(call("POST", "/engine/v1/dev/dequeue", cli, { currentWorker: "", oldWorkers: [] }));
        if (dequeuedMessages.length === 0) return all;
        all.push(...dequeuedMessages);
      }
    },
    /** Waits for one run to be handed out; the others stay for later calls. */
    async take(id: string, withinMs = 10_000): Promise<Taken> {
      // The official server holds a call that finds nothing for 10 s, so what came before is looked at first.
      for (const end = Date.now() + withinMs; ; await Bun.sleep(100)) {
        const at = waiting.findIndex((taken) => taken.run.friendlyId === id);
        if (at >= 0) return waiting.splice(at, 1)[0]!;
        if (Date.now() >= end) throw new Error(`run ${id} was not handed out in ${withinMs} ms`);
        waiting.push(...(await worker.takeAll()));
      }
    },
    start: (id: string, snapshot: string) => call("POST", `/engine/v1/dev/runs/${id}/snapshots/${snapshot}/attempts/start`, cli, START),
    /** Takes and starts a run; gives the snapshot its end must name. */
    async begin(id: string, withinMs?: number) {
      const taken = await worker.take(id, withinMs);
      const { snapshot, execution, envVars } = await must(worker.start(id, taken.snapshot.friendlyId));
      return { snapshot: snapshot.friendlyId as string, execution, envVars };
    },
    end: (id: string, snapshot: string, completion: object) =>
      call("POST", `/engine/v1/dev/runs/${id}/snapshots/${snapshot}/attempts/complete`, cli, { completion: { id, usage: { durationMs: 5 }, ...completion } }),
    done: (id: string, snapshot: string, output: unknown = null) => worker.end(id, snapshot, { ok: true, output: JSON.stringify(output), outputType: "application/json" }),
    latest: async (id: string) => (await must(call("GET", `/engine/v1/dev/runs/${id}/snapshots/latest`, cli))).execution as any,
    /** Stays connected as the CLI does: a schedule starts runs in development only while it is. The server ends each stream after a while. */
    async connect(forMs: number) {
      for (const end = Date.now() + forMs; Date.now() < end; await Bun.sleep(500)) {
        const stream = await fetch(new URL("/engine/v1/dev/presence", a.url), { headers: { authorization: `Bearer ${cli}`, accept: "text/event-stream" } }).catch(() => null);
        if (stream?.ok) for await (const _ of stream.body ?? []);
      }
    },
    /** Waits for any run of a task to be handed out. */
    async takeOne(task: string, withinMs: number): Promise<Taken> {
      for (const end = Date.now() + withinMs; Date.now() < end; await Bun.sleep(500)) {
        const all = await worker.takeAll();
        for (const taken of all) if ((await worker.read(taken.run.friendlyId)).taskIdentifier === task) return taken;
      }
      throw new Error(`no run of ${task} was handed out in ${withinMs} ms`);
    },
    until,
  };
  if (tasks.length) await worker.register(tasks);
  return worker;
}
