// Runs the official CLI's `dev` on the contract project until the server lists its tasks, then stays up.
//   TARGET=official bun contract/dev.ts
import { join } from "node:path";
import { TARGET, account } from "./target.ts";

/** `folder` is the project to run, `more` what its tasks find in their environment. */
export async function startDev(folder = "example", more: Record<string, string> = {}) {
  const { pat, projectRef } = account();
  const cwd = join(import.meta.dir, folder);
  const proc = Bun.spawn(
    ["node", join(import.meta.dir, "node_modules/trigger.dev/dist/esm/index.js"), "dev", "--skip-update-check", "--skip-telemetry", "--log-level", "log"],
    {
      cwd,
      env: { ...process.env, ...more, TRIGGER_ACCESS_TOKEN: pat, TRIGGER_API_URL: TARGET.url, TRIGGER_PROJECT_REF: projectRef, CI: "1" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  let log = "";
  const read = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) log += new TextDecoder().decode(chunk);
  };
  void read(proc.stdout);
  void read(proc.stderr);
  for (let i = 0; i < 240; i += 1) {
    if (/Local worker ready/i.test(log)) return { stop: async () => (proc.kill(), await proc.exited), log: () => log };
    if (proc.exitCode !== null) break;
    await Bun.sleep(250);
  }
  proc.kill();
  throw new Error(`trigger dev did not become ready:\n${log.slice(-3000)}`);
}

if (import.meta.main) {
  const dev = await startDev();
  console.log(dev.log());
  process.on("SIGINT", async () => (await dev.stop(), process.exit(0)));
}
