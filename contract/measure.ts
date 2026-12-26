// Measures the server that TARGET names, and writes what it found as JSON. It plays the supervisor and the code it runs, so
// what is measured is the server and its stores, not the containers of tasks. bench/compare/run.sh calls it:
//   TARGET=official|blok bun measure.ts <file>
// SOAK=<seconds> measures instead a steady load of RATE triggers per second for that long, and how memory and disk move meanwhile.
import { configure, tasks } from "@trigger.dev/sdk";
import { deployer } from "./deployer.ts";
import { headers } from "./supervisor.ts";
import { TARGET, account } from "./target.ts";
import { until } from "./worker.ts";

const number = (name: string, otherwise: number) => Number(process.env[name] ?? otherwise);
const [RUNS, DRAIN, CLIENTS, REST] = [number("RUNS", 5000), number("DRAIN", 3000), number("CLIENTS", 32), number("REST", 60)];
const [ENVIRONMENTS, SOAK, RATE] = [number("ENVIRONMENTS", 20), number("SOAK", 0), number("RATE", 20)];
const SUPERVISORS = 10;
const url = account().url;

// ---- What the containers use, as Docker counts it.
// Only what the server needs: not the registry, nor the supervisor and the proxy it talks to Docker through.
const PARTS = TARGET.name === "blok" ? /^trigger-port-(server|postgres|clickhouse|objects)-1$/ : /^trigger-bench-(webapp|postgres|redis|clickhouse|minio|s2|webhook-redis)-1$/;
const docker = async (path: string) => (await fetch(`http://docker${path}`, { unix: process.env.DOCKER_HOST?.replace("unix://", "") ?? "/var/run/docker.sock" })).json() as Promise<any>;
const parts = ((await docker("/containers/json")) as { Id: string; Names: string[] }[]).flatMap(({ Id, Names }) => {
  const part = PARTS.exec(Names[0]!.slice(1))?.[1];
  return part ? [{ id: Id, part }] : [];
});
type Use = Record<string, { mib: number; cpu: number }>;
/** Memory now, without the pages of files the system can take back, as `docker stats` shows it; and seconds of CPU since the start. */
async function use(): Promise<Use> {
  const read = await Promise.all(parts.map(async ({ id, part }) => {
    const { memory_stats: memory, cpu_stats: cpu } = await docker(`/containers/${id}/stats?stream=false&one-shot=true`);
    const files = memory.stats.inactive_file ?? memory.stats.total_inactive_file ?? 0;
    return [part, { mib: (memory.usage - files) / 2 ** 20, cpu: cpu.cpu_usage.total_usage / 1e9 }] as const;
  }));
  return Object.fromEntries(read);
}
const total = (of: Use, what: "mib" | "cpu") => Object.values(of).reduce((sum, part) => sum + part[what], 0);
const round = (value: number, digits = 0) => Number(value.toFixed(digits));
/** Seconds of CPU between two looks: of each container, and of all. */
const spent = (before: Use, after: Use) => ({ total: round(total(after, "cpu") - total(before, "cpu"), 1), ...Object.fromEntries(Object.entries(after).map(([part, { cpu }]) => [part, round(cpu - before[part]!.cpu, 1)])) });
const memory = (of: Use) => Object.fromEntries(Object.entries(of).map(([part, { mib }]) => [part, round(mib)]));

function spread(ms: number[]) {
  const sorted = ms.toSorted((x, y) => x - y);
  const at = (share: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0, 1);
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

const phases: Record<string, unknown> = {};
let peak: Use = {};
/** Runs a phase while it watches what the containers use. */
async function phase<T extends object>(name: string, work: () => Promise<T>) {
  if (name !== "rest" && (name === "soak") !== SOAK > 0) return;
  const before = await use();
  let highest = before;
  let going = true;
  const watching = (async () => {
    while (going) {
      const now = await use();
      if (total(now, "mib") > total(highest, "mib")) highest = now;
      await Bun.sleep(500);
    }
  })();
  const from = performance.now();
  const found = await work();
  const seconds = (performance.now() - from) / 1000;
  going = false;
  await watching;
  if (total(highest, "mib") > total(peak, "mib")) peak = highest;
  phases[name] = { seconds: round(seconds, 1), ...found, cpuSeconds: spent(before, await use()), peakMib: round(total(highest, "mib")) };
  console.log(name, JSON.stringify(phases[name]));
}

/** `count` calls by CLIENTS at once, each waiting for its answer before the next. */
async function load(count: number, one: (n: number) => Promise<Response>) {
  const ms: number[] = [];
  const failed: Record<string, number> = {};
  let next = 0;
  const from = performance.now();
  await Promise.all(Array.from({ length: CLIENTS }, async () => {
    for (let n = next++; n < count; n = next++) {
      const start = performance.now();
      const answer = await one(n).then(async (res) => (await res.arrayBuffer(), res.ok ? "" : String(res.status)), () => "no answer");
      ms.push(performance.now() - start);
      if (answer) failed[answer] = (failed[answer] ?? 0) + 1;
    }
  }));
  return { calls: count, perSecond: round(count / ((performance.now() - from) / 1000)), ...spread(ms), failed };
}

async function size(part: string, folder: string) {
  const found = parts.find((one) => one.part === part);
  if (!found) return 0;
  const out = await new Response(Bun.spawn(["docker", "exec", found.id, "du", "-sm", folder], { stderr: "ignore" }).stdout).text();
  return Number(out.split("\t")[0]);
}
const disk = async () => ({ postgres: await size("postgres", "/var/lib/postgresql/data"), clickhouse: await size("clickhouse", "/var/lib/clickhouse") });

// ---- A supervisor, and the code of a run that ends as soon as it starts.
const { token } = await TARGET.supervisor();
async function engine(path: string, body: object) {
  const res = await fetch(new URL(`/engine/v1/worker-actions${path}`, url), {
    method: "POST", headers: { ...headers(token), "content-type": "application/json", "x-trigger-worker-runner-id": "runner-bench" }, body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
type Message = { run: { friendlyId: string }; snapshot: { friendlyId: string } };
async function execute({ run, snapshot }: Message) {
  const started = await engine(`/runs/${run.friendlyId}/snapshots/${snapshot.friendlyId}/attempts/start`, { supportsRunTokenRefresh: true });
  await engine(`/runs/${run.friendlyId}/snapshots/${started.snapshot.friendlyId}/attempts/complete`, {
    completion: { ok: true, id: run.friendlyId, output: '{"done":true}', outputType: "application/json", usage: { durationMs: 1 } },
  });
}
/** Takes runs until told to stop. `idleMs` is how long the official supervisor waits after an answer with none. */
function supervise(consumers: number, idleMs: number, taken: (message: Message) => void) {
  let going = true;
  const working = Array.from({ length: consumers }, async () => {
    while (going) {
      const messages: Message[] = await engine("/dequeue", {});
      messages.forEach(taken);
      if (messages.length === 0) await Bun.sleep(idleMs);
    }
  });
  return async () => {
    going = false;
    await Promise.all(working);
  };
}

// ---- The phases.
const trigger = (key: string, task: string, payload: object) =>
  fetch(new URL(`/api/v1/tasks/${task}/trigger`, url), { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ payload, options: {} }) });

type Project = Awaited<ReturnType<typeof deployer>>;
const projects: Project[] = [];
for (let i = 0; i < 3 + ENVIRONMENTS; i += 1) {
  projects.push(await deployer());
  await projects[i]!.deploy([{ id: "work" }]);
}
const [quiet, drained, loaded, ...many] = projects as [Project, Project, Project, ...Project[]];

await phase("rest", async () => {
  await Bun.sleep(REST * 1000);
  return {};
});
const rest = await use();

await phase("start", async () => {
  // From the call that triggers a run to the moment the supervisor has it, with nothing else going on.
  const arrived = new Map<string, number>();
  const stop = supervise(1, 1000, (message) => {
    arrived.set(message.run.friendlyId, performance.now());
    void execute(message);
  });
  const ms: number[] = [];
  for (let i = 0; i < 100; i += 1) {
    const from = performance.now();
    const id = await quiet.trigger("work");
    await until(async () => arrived.has(id), Boolean, 60_000);
    ms.push(arrived.get(id)! - from);
    await Bun.sleep(Math.random() * 300);
  }
  await stop();
  return { runs: ms.length, ...spread(ms) };
});

/** Runs that wait in the queues of some environments, taken, started and ended as fast as the server allows. */
const drain = (projects: Project[]) => async () => {
  const filled = await load(DRAIN, (n) => trigger(projects[n % projects.length]!.secretKey, "work", { n }));
  const lost = Object.values(filled.failed).reduce((a, b) => a + b, 0);
  const from = performance.now();
  const done: number[] = [];
  const failed: string[] = [];
  const stop = supervise(SUPERVISORS, 100, (message) => {
    void execute(message).then(() => done.push(performance.now()), (error) => failed.push(String(error)));
  });
  await until(async () => done.length + failed.length, (ended) => ended >= DRAIN - lost, 1_200_000);
  await stop();
  return { runs: DRAIN, environments: projects.length, perSecond: round(done.length / ((done.at(-1)! - from) / 1000)), failed: failed.length + lost, why: failed.slice(0, 3) };
};
await phase("drain", drain([drained]));
await phase("drainMany", drain(many));

const ids: string[] = [];
await phase("trigger", () =>
  load(RUNS, async (n) => {
    const res = await trigger(loaded.secretKey, "work", { n, text: "x".repeat(500) });
    if (res.ok) ids.push((await res.clone().json()).id);
    return res;
  }),
);

await phase("batch", async () => {
  configure({ baseURL: url, accessToken: loaded.secretKey });
  const ms: number[] = [];
  // Both servers take 1,200 items at once from an organization, and then 100 every 10 s.
  for (let i = 0; i < 10; i += 1) {
    const from = performance.now();
    await tasks.batchTrigger("work", Array.from({ length: 100 }, (_, n) => ({ payload: { n } })));
    ms.push(performance.now() - from);
  }
  return { batches: ms.length, of: 100, ...spread(ms) };
});

const get = (path: string, key = loaded.secretKey) => fetch(new URL(path, url), { headers: { authorization: `Bearer ${key}` } });
await phase("read", () => load(RUNS, (n) => get(`/api/v3/runs/${ids[(n * 7919) % ids.length]}`)));
await phase("list", () => load(RUNS / 5, () => get("/api/v1/runs?page[size]=25&filter[status]=QUEUED")));

await phase("soak", async () => {
  // Calls leave at their time whether or not earlier ones came back, and count from that time: a server that stops for a moment
  // pays for all the calls that moment held.
  const failed: Record<string, number> = {};
  const minutes: { trigger: number[]; read: number[]; list: number[]; arrive: number[] }[] = [];
  const from = performance.now();
  const minute = () => (minutes[Math.floor((performance.now() - from) / 60_000)] ??= { trigger: [], read: [], list: [], arrive: [] });
  const sent = new Map<string, number>();
  const early = new Map<string, number>();
  const made: { id: string; key: string }[] = [];
  let [done, broken] = [0, 0];
  const arrive = (due: number, at: number) => minute().arrive.push(at - due);
  const stop = supervise(SUPERVISORS, 100, (message) => {
    const id = message.run.friendlyId;
    const due = sent.get(id);
    if (due === undefined) early.set(id, performance.now());
    else arrive(due, performance.now());
    void execute(message).then(() => done++, () => broken++);
  });
  const waiting = new Set<Promise<void>>();
  const send = (kind: "trigger" | "read" | "list", perSecond: number, one: (n: number, due: number) => Promise<Response>) => (async () => {
    for (let n = 0; n < perSecond * SOAK; n += 1) {
      const due = from + (n * 1000) / perSecond;
      const wait = due - performance.now();
      if (wait > 0) await Bun.sleep(wait);
      const call = one(n, due).then(async (res) => (await res.arrayBuffer(), res.ok ? "" : String(res.status)), () => "no answer").then((answer) => {
        minute()[kind].push(performance.now() - due);
        if (answer) failed[`${kind} ${answer}`] = (failed[`${kind} ${answer}`] ?? 0) + 1;
      });
      waiting.add(call);
      void call.finally(() => waiting.delete(call));
    }
  })();
  const samples: object[] = [];
  let sampling = true;
  const looks = (async () => {
    while (sampling) {
      const now = await use();
      samples.push({ second: round((performance.now() - from) / 1000), mib: memory(now), cpu: round(total(now, "cpu"), 1), disk: await disk(), done });
      await Bun.sleep(30_000);
    }
  })();
  const key = (n: number) => many[n % many.length]!.secretKey;
  await Promise.all([
    send("trigger", RATE, async (n, due) => {
      const res = await trigger(key(n), "work", { n, text: "x".repeat(500) });
      if (res.ok) {
        const { id } = await res.clone().json();
        const at = early.get(id);
        if (at === undefined) sent.set(id, due);
        else arrive(due, at);
        early.delete(id);
        made.push({ id, key: key(n) });
      }
      return res;
    }),
    send("read", RATE, async (n) => {
      const one = made[(n * 7919) % (made.length || 1)];
      return one ? get(`/api/v3/runs/${one.id}`, one.key) : new Response();
    }),
    send("list", Math.max(1, RATE / 10), (n) => get("/api/v1/runs?page[size]=25", key(n))),
  ]);
  await Promise.all(waiting);
  await until(async () => done + broken, (ended) => ended >= made.length, 600_000);
  const over = round((performance.now() - from) / 1000 - SOAK, 1);
  await stop();
  sampling = false;
  await looks;
  const kinds = ["trigger", "read", "list", "arrive"] as const;
  return {
    runs: made.length, ended: done, failed: { ...failed, ...(broken ? { broken } : {}) }, secondsToCatchUp: over,
    ...Object.fromEntries(kinds.map((kind) => [kind, spread(minutes.flatMap((of) => of?.[kind] ?? []))])),
    minutes: minutes.map((of) => Object.fromEntries(kinds.map((kind) => [kind, spread(of[kind])]))), samples,
  };
});

const { ServerVersion, NCPU, MemTotal, Architecture } = await docker("/info");
const machine = { cpus: NCPU, gib: round(MemTotal / 2 ** 30), architecture: Architecture, docker: ServerVersion };
const answer = { system: TARGET.name, at: new Date().toISOString(), machine, load: { RUNS, DRAIN, CLIENTS, ENVIRONMENTS, SOAK, RATE, apart: "DOCKER_HOST" in process.env }, rest: { total: round(total(rest, "mib")), parts: memory(rest) }, peak: { total: round(total(peak, "mib")), parts: memory(peak) }, phases, disk: await disk() };
await Bun.write(process.argv[2]!, JSON.stringify(answer, null, 2));
process.exit(0);
