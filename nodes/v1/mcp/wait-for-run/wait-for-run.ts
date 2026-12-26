// Waits until a run ends. It only reads, so what it asks the database runs on its own each time and holds no connection
// while it waits.
type Input = { runId: string; environmentId: string; timeoutInSeconds?: number };
type Ctx = { sql: (text: string, params: unknown[]) => Promise<{ rows: { isCompleted: boolean }[] }> };

const FIRST_PAUSE_MS = 250;
const LONGEST_PAUSE_MS = 2_000;
const LONGEST_WAIT_S = 50;
const RUN = `SELECT finished_at IS NOT NULL AS "isCompleted" FROM runs WHERE id = $1 AND environment_id = $2`;

export default async function execute({ runId, environmentId, timeoutInSeconds = LONGEST_WAIT_S }: Input, ctx: Ctx) {
  const until = Date.now() + Math.min(Math.max(timeoutInSeconds, 0), LONGEST_WAIT_S) * 1000;
  for (let pause = FIRST_PAUSE_MS; ; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
    const run = (await ctx.sql(RUN, [runId, environmentId])).rows[0];
    if (!run) throw Object.assign(new Error("Run not found"), { code: "not_found" });
    const left = until - Date.now();
    if (run.isCompleted || left <= 0) return { isCompleted: run.isCompleted };
    await new Promise((wake) => setTimeout(wake, Math.min(pause, left)));
  }
}
