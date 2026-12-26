// What the requests of `requests.ts` are about: the same people, tasks, runs and objects on the server under test. Everything is
// made through the public API, so both servers get there by the same calls.
import { person } from "../person.ts";
import { account } from "../target.ts";
import { deployer } from "../deployer.ts";
import { call, must, startWorker } from "../worker.ts";

const TASKS = [
  { id: "work" },
  { id: "queued", queue: { name: "narrow", concurrencyLimit: 2 } },
  { id: "daily", triggerSource: "schedule" },
  { id: "windows", buffer: { maxItems: 3, maxDelay: "1h" } },
];
export type World = Record<string, string>;

export async function makeWorld(): Promise<World> {
  const { pat, org } = account();
  const dev = await startWorker(TASKS);
  const about = { payload: { name: "Ana", n: 1 } };
  const start = async (options: object = {}, task = "work") => (await must(dev.call("POST", `/api/v1/tasks/${task}/trigger`, { ...about, options }))).id as string;

  const done = await start({ tags: ["red", "blue"], metadata: '{"step":1}', metadataType: "application/json", idempotencyKey: "done-key", maxAttempts: 2 });
  let { snapshot } = await dev.begin(done);
  await must(dev.done(done, snapshot, { ok: true, items: [1, 2] }));
  const failed = await start({ maxAttempts: 1 });
  ({ snapshot } = await dev.begin(failed));
  await must(dev.end(failed, snapshot, { ok: false, error: { type: "BUILT_IN_ERROR", name: "TypeError", message: "no good", stackTrace: "TypeError: no good\n    at run (src/tasks.ts:3:9)" } }));
  const executing = await start();
  const { snapshot: executingSnapshot } = await dev.begin(executing);
  const canceled = await start({ delay: "1h" });
  await must(dev.call("POST", `/api/v2/runs/${canceled}/cancel`));
  const delayed = await start({ delay: "2h", ttl: "1h", priority: 5, concurrencyKey: "k1", machine: "small-2x" });
  const batch = await must(dev.call("POST", "/api/v3/batches", { runCount: 2 }));
  await must(dev.call("POST", "/api/v2/tasks/batch", { items: [{ task: "queued", payload: { a: 1 } }] }));
  const lines = [0, 1].map((index) => JSON.stringify({ index, task: "queued", payload: { index } })).join("\n");
  await fetch(new URL(`/api/v3/batches/${batch.id}/items`, account().url), { method: "POST", headers: { authorization: `Bearer ${dev.key}`, "content-type": "application/x-ndjson" }, body: `${lines}\n` });
  const token = await must(dev.call("POST", "/api/v1/waitpoints/tokens", { timeout: "1h", tags: ["t1"], idempotencyKey: "tok" }));
  const doneToken = await must(dev.call("POST", "/api/v1/waitpoints/tokens", {}));
  await must(dev.call("POST", `/api/v1/waitpoints/tokens/${doneToken.id}/complete`, { data: { yes: true } }));
  const schedule = await must(dev.call("POST", "/api/v1/schedules", { task: "daily", cron: "0 5 * * *", deduplicationKey: "s1", externalId: "user_1", timezone: "America/Sao_Paulo" }));
  await must(call("POST", `/api/v1/projects/${dev.projectRef}/envvars/dev`, pat, { name: "COLOR", value: "green" }));
  const queue = (await must(dev.call("GET", "/api/v1/queues/narrow?type=custom"))).id as string;

  const prod = await deployer({ projectRef: dev.projectRef, pat });
  const old = await prod.deploy(TASKS);
  const now = await prod.deploy(TASKS);
  const inProd = await prod.trigger("work");
  const open = await must(prod.initialize());
  const strangerPat = await person(`stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  const stranger = await startWorker([{ id: "work" }]);
  const strangers = await stranger.trigger("work");
  const jwt = async (scopes: string[]) => (await must(call("POST", `/api/v1/projects/${dev.projectRef}/dev/jwt`, pat, { claims: { scopes }, expirationTime: "1h" }))).token as string;
  const projects = await must(call("GET", "/api/v1/projects", pat));
  const mine = projects.find((one: { externalRef: string }) => one.externalRef === dev.projectRef);
  return {
    pat, key: dev.key, prodKey: prod.secretKey, deployKey: prod.key, strangerPat, strangerKey: stranger.key, strangerRun: strangers,
    jwtAll: await jwt(["read:runs", "write:runs", "read:tasks", "write:tasks"]), jwtRun: await jwt([`read:runs:${done}`]), jwtNone: await jwt([]),
    projectRef: dev.projectRef, org: mine.organization.slug, accountOrg: org, version: dev.version,
    done, failed, executing, executingSnapshot, canceled, delayed, batch: batch.id, token: token.id, doneToken: doneToken.id, schedule: schedule.id, queue,
    deployment: now.id, deployedVersion: now.version, oldVersion: old.version, openDeployment: open.id, inProd,
  };
}
