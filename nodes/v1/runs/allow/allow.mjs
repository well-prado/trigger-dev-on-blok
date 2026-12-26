import { may, need } from "../../tokens/lib/lib.mjs";

export default async function execute({ scopes = [], action, environmentId, runId, triggers }, ctx) {
  if (scopes.includes("admin")) return { allowed: true };
  const { rows } = await ctx.sql("SELECT task, tags, batch_id FROM runs WHERE id = $1 AND environment_id = $2", [runId, environmentId]);
  const run = rows[0];
  if (!run) return { allowed: true };
  const names = [`runs:${runId}`, `tasks:${run.task}`];
  if (action === "read") names.push(...run.tags.map((tag) => `tags:${tag}`), ...(run.batch_id ? [`batch:${run.batch_id}`] : []));
  need(scopes, action, names);
  if (triggers && !may(scopes, "trigger", `tasks:${run.task}`)) {
    throw Object.assign(new Error(`Replaying this run needs permission to trigger the ${run.task} task`), { code: "cannot_trigger" });
  }
  return { allowed: true };
}
