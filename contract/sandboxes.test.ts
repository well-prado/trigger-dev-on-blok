// What only the sandboxes can get wrong, with the official runner in them: a runner killed in the middle, a cancelled run whose
// sandbox is frozen, a wait that ends while the memory is written, and a sandbox that gets another run. Needs `cloud.ts`, SANDBOX_TEAM on the server and the example deployed to production.
import { beforeAll, describe, expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { $ } from "bun";
import { configure, runs, tasks } from "@trigger.dev/sdk";
import { TARGET, account } from "./target.ts";

const CLOUD = process.env.SANDBOX_CLOUD;
beforeAll(() => configure({ baseURL: TARGET.url, accessToken: account().prodKey }));
const finished = (id: string) => runs.poll(id, { pollIntervalMs: 250 });
/** The container of a run of `sleeps` that tells, once it is in that state. A container is as old as the first run it had. */
const container = async (run: string, state = "running") => {
  for (let i = 0; i < 200; i++, await Bun.sleep(200)) {
    const machine = (await runs.retrieve(run)).metadata?.machine as string | undefined;
    if (machine && (await $`docker inspect -f {{.State.Status}} ${machine}`.nothrow().quiet().text()).trim() === state) return machine;
  }
  throw new Error(`no ${state} sandbox of ${run}`);
};

describe.skipIf(!CLOUD)("sandboxes", () => {
  test.concurrent("a run whose sandbox is killed is tried again in another", async () => {
    const { id } = await tasks.trigger("sleeps", { seconds: 4, tells: true });
    const first = await container(id);
    while ((await runs.retrieve(id)).status !== "EXECUTING") await Bun.sleep(100);
    await $`docker kill ${first}`.quiet();
    const run = await finished(id);
    expect([run.status, run.attemptCount]).toEqual(["COMPLETED", 2]);
  }, 60_000);
  test.concurrent("a run is not lost when its wait ends about when its sandbox is frozen", async () => {
    const ids = await Promise.all([6, 6.5, 7, 7.5, 8, 9].map(async (seconds) => (await tasks.trigger("sleeps", { seconds })).id));
    const ended = await Promise.all(ids.map(finished));
    expect(ended.map(({ status, attemptCount }) => [status, attemptCount])).toEqual(ids.map(() => ["COMPLETED", 1]));
  }, 60_000);
  test.concurrent("a frozen run that is cancelled leaves no sandbox", async () => {
    const { id } = await tasks.trigger("sleeps", { seconds: 600, tells: true });
    const machine = await container(id, "paused");
    await runs.cancel(id);
    expect((await finished(id)).status).toBe("CANCELED");
    const left = async () => (await $`docker ps -q --filter id=${machine}`.quiet().text()).trim();
    // One cancelled just before its memory was written comes back to end its run, and then waits a while for another.
    for (let i = 0; i < 40 && (await left()); i++) await Bun.sleep(1000);
    expect(await left()).toBe("");
  }, 60_000);
  test.concurrent("a run starts at once in the sandbox of one that is over", async () => {
    await finished((await tasks.trigger("where", {})).id);
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(1000); // The runner says that its run is over before it asks for another.
      const asked = Date.now();
      const { id, output } = await finished((await tasks.trigger("where", {})).id);
      const { machine, startedAt } = output as { machine: string; startedAt: number };
      expect((await $`docker inspect -f {{.Config.Labels.run}} ${machine}`.quiet().text()).trim()).not.toBe(id);
      expect(startedAt - asked).toBeLessThan(1000);
    }
  }, 60_000);
  test.concurrent("a sandbox that waits in vain for another run ends", async () => {
    const { output } = await finished((await tasks.trigger("where", {}, { machine: "small-2x" })).id);
    const state = async () => (await $`docker inspect -f {{.State.Status}} ${(output as any).machine}`.quiet().text()).trim();
    expect(await state()).toBe("running");
    for (let i = 0; i < 40 && (await state()) === "running"; i++) await Bun.sleep(1000);
    expect(await state()).toBe("exited");
  }, 60_000);
});

// Only BLOK Cloud's own sandboxes keep code in: `cloud.ts` runs plain containers.
describe.skipIf(!process.env.SANDBOX_REAL)("code in a sandbox", () => {
  test("reaches the platform, but not the machine it is on, the panel, a cloud's metadata or another sandbox", async () => {
    // Open to anyone on this machine, on every one of its addresses.
    const local = Bun.listen({ hostname: "0.0.0.0", port: 0, socket: { data() {} } });
    try {
      const other = await tasks.trigger("looks-around", { listenMs: 45_000 });
      let own: string[] | undefined;
      for (let i = 0; i < 100 && !own; i++, await Bun.sleep(200)) own = (await runs.retrieve(other.id)).metadata?.own as string[] | undefined;
      expect(own?.length).toBeGreaterThan(0);
      const first = await finished((await tasks.trigger("looks-around", {})).id);
      const { own: mine, variables, kernel } = first.output as any;
      // A sandbox has a network of two addresses: the machine's, and its own after it.
      const gateway = (ip: string) => ip.replace(/\d+$/, (last) => String(Number(last) - 1));

      const machine = [...[...mine, ...own!].map(gateway), ...Object.values(networkInterfaces()).flat().map((one) => one!.address), "127.0.0.1"].filter((ip) => ip.includes("."));
      const platform = new URL(TARGET.url).host;
      const refused = [
        ...new Set(machine.flatMap((ip) => [`${ip}:${local.port}`, `${ip}:${new URL(CLOUD!).port}`, `${ip}:22`])),
        ...own!.map((ip) => `${ip}:4444`),
        "169.254.169.254:80",
        "168.63.129.16:80",
        "100.100.100.200:80",
      ];
      const { id } = await tasks.trigger("looks-around", { addresses: [platform, ...refused], urls: own!.map((ip) => `http://${gateway(ip)}:9180/env`) });
      const run = await finished(id);
      expect((await runs.retrieve(other.id)).status).toBe("EXECUTING"); // or nobody was listening
      expect((run.output as any).open).toEqual([platform]);
      // What the machine says of a sandbox it says only to that sandbox, whichever address is asked.
      const told = (run.output as any).read.map((text: string) => JSON.parse(text).TRIGGER_RUN_ID);
      // One that is warm says of its first run.
      expect(told).toHaveLength(1);
      expect([id, first.id]).toContain(told[0]);
      expect(kernel).toContain("gvisor");
      expect(variables.filter((name: string) => /^BLOK_|^SANDBOX_|^DATABASE|MANAGED_SECRET|WORKER_TOKEN/.test(name))).toEqual([]);
      await runs.cancel(other.id);
    } finally {
      local.stop(true);
    }
  }, 90_000);
});
