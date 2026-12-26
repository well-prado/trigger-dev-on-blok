// What a deployed run costs while it waits, and how long it takes to start and to go on. Needs the example deployed to
// production, and nothing else running there:
//   TARGET=blok|official ENGINE=docker|podman [DISK=<folder of frozen sandboxes>] bun waiting.ts [runs]
import { $ } from "bun";
import { readFileSync } from "node:fs";
import { configure, runs, tasks, wait } from "@trigger.dev/sdk";
import { TARGET, account } from "./target.ts";

const { ENGINE: engine = "docker", DISK: disk } = process.env;
const count = Number(process.argv[2] ?? 8);
configure({ baseURL: TARGET.url, accessToken: account().prodKey });

const finished = async (id: string) => {
  const run = await runs.poll(id, { pollIntervalMs: 100 });
  if (run.status !== "COMPLETED") throw new Error(`${id} ended as ${run.status}`);
  return run;
};
const times = (list: number[]) => {
  const sorted = list.toSorted((a, b) => a - b);
  return { p50: sorted[Math.floor(sorted.length / 2)], worst: sorted.at(-1), of: sorted.length };
};
const available = () => Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1024;
const boxes = async () => (await $`${engine} ps -q --no-trunc --filter status=running`.quiet().text()).split("\n").filter(Boolean);
const megabytes = (text: string) => {
  const [, n, unit] = /^([\d.]+)\s*([KMG]?)i?B/.exec(text)!;
  return Number(n) * ({ K: 1 / 1024, M: 1, G: 1024 }[unit!] ?? 1 / 1024 / 1024);
};
const used = async (ids: string[]) =>
  ids.length ? (await $`${engine} stats --no-stream --format ${"{{.MemUsage}}"} ${ids}`.quiet().text()).split("\n").filter(Boolean).reduce((sum, line) => sum + megabytes(line), 0) : 0;
const onDisk = async () => (disk ? Number((await $`du -sm ${disk}`.nothrow().quiet().text()).split("\t")[0]) : 0);

async function start(machine: "micro" | "small-1x" | "small-2x") {
  const asked = Date.now();
  const { output } = await finished((await tasks.trigger("where", {}, { machine })).id);
  return (output as { startedAt: number }).startedAt - asked;
}

const cold: number[] = [];
for (const machine of ["micro", "small-2x", "small-1x"] as const) cold.push(await start(machine));
const again: number[] = [];
for (let i = 0; i < 10; i++) {
  await Bun.sleep(500);
  again.push(await start("small-1x"));
}

await Bun.sleep(35_000); // Until none waits for another run.
const before = { boxes: await boxes(), available: available(), disk: await onDisk() };
const waiting = await Promise.all(
  Array.from({ length: count }, async () => {
    const token = await wait.createToken({ timeout: "10m" });
    return { token: token.id, run: (await tasks.trigger("waits-for-token", { tokenId: token.id })).id };
  }),
);
for (const { run } of waiting) while (["QUEUED", "DEQUEUED"].includes((await runs.retrieve(run)).status)) await Bun.sleep(200); // A server that frees nothing says no more than EXECUTING.
await Bun.sleep(20_000);
const left = (await boxes()).filter((id) => !before.boxes.includes(id));
const memory = { ofContainers: (await used(left)) / count, ofMachine: (before.available - available()) / count, onDisk: ((await onDisk()) - before.disk) / count };

const back: number[] = [];
for (const { token, run } of waiting) {
  const asked = Date.now();
  await wait.completeToken(token, { approved: true });
  back.push((await finished(run)).finishedAt!.getTime() - asked);
}
console.log(JSON.stringify({ target: TARGET.name, startMs: times(cold), nextStartMs: times(again), waiting: count, containersLeft: left.length, mebibytesPerWaitingRun: memory, backMs: times(back) }, null, 1));
