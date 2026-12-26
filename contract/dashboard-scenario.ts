// Puts the same small history on the server under test, so its screens can be compared with the original's:
// runs of every kind, waitpoint tokens, schedules, environment variables. Writes the ids to .contract/scenario-<target>.json.
//   TARGET=blok bun dashboard-scenario.ts
import { writeFileSync } from "node:fs";
import { configure, envvars, runs, schedules, tasks, wait } from "@trigger.dev/sdk";
import { startDev } from "./dev.ts";
import { TARGET, account } from "./target.ts";

const { devKey, projectRef } = account();
configure({ baseURL: TARGET.url, accessToken: devKey });
const dev = await startDev();
const done = async (id: string) => {
  for (let i = 0; i < 240; i += 1) {
    const run = await runs.retrieve(id);
    if (run.isCompleted) return run;
    await Bun.sleep(250);
  }
  throw new Error(`${id} did not end`);
};

const ids: Record<string, string> = {};
const start = async (name: string, task: string, payload: unknown, options: Parameters<typeof tasks.trigger>[2] = {}) => {
  ids[name] = (await tasks.trigger(task, payload, options)).id;
  return ids[name]!;
};
await done(await start("echo", "echo", { hello: "world" }, { tags: ["customer:1", "blue"], metadata: { plan: "pro" } }));
await done(await start("failed", "always-fails", {}));
await done(await start("parent", "parent", { value: 7 }));
await done(await start("spoke", "speaks", { words: ["good", "morning"], everyMs: 50 }));
await done(await start("retried", "fails-twice", {}));
await done(await start("fanOut", "fan-out", { count: 3 }));
const calls = [{ system: "openai.responses", model: "gpt-4o", input: 1200, output: 30, cached: 1000 }, { system: "anthropic.messages", model: "claude-sonnet-4-5", input: 900, output: 40 }, { system: "openai.responses", model: "gpt-4o", input: 700, output: 20 }];
await done(await start("asked", "asks-model", { calls }));
await start("delayed", "echo", { later: true }, { delay: "2h", ttl: "3h" });
await runs.cancel(await start("canceled", "echo", { never: true }, { delay: "1h" }));

const waiting = await wait.createToken({ timeout: "12h", tags: ["approval"], idempotencyKey: `open-${Date.now()}` });
const answered = await wait.createToken({ timeout: "1h" });
await wait.completeToken(answered, { approved: true });
Object.assign(ids, { waitingToken: waiting.id, answeredToken: answered.id });
await start("waits", "waits-for-token", { tokenId: waiting.id });
await done(await start("waited", "waits-for-token", { tokenId: answered.id }));

ids.schedule = (await schedules.create({ task: "on-schedule", cron: "0 9 * * 1", timezone: "America/Sao_Paulo", externalId: "customer-1", deduplicationKey: "monday" })).id;
await envvars.upload(projectRef, "dev", { variables: { GREETING: "hello", API_URL: "https://example.com" }, override: true });

await Bun.sleep(2_000);
await dev.stop();
writeFileSync(`.contract/scenario-${TARGET.name}.json`, JSON.stringify(ids, null, 2));
console.log(ids);
process.exit(0);
