// Which environment a tool of the MCP server is about, and whether the caller may read it.
import { may } from "../../tokens/lib/lib.mjs";

const STAGES = { dev: "DEVELOPMENT", staging: "STAGING", preview: "PREVIEW", prod: "PRODUCTION" };
const SHOWN = 10;

function refuse(code, message) {
  throw Object.assign(new Error(message), { code });
}

const MINE = `FROM projects p
  JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
  JOIN organization_members m ON m.organization_id = o.id AND m.user_id = $1
  WHERE p.deleted_at IS NULL`;

/** An agent that named no project, or a wrong one, is told those it can use. */
async function usable(userId, caller, ctx) {
  const { rows } = await ctx.sql(`SELECT p.external_ref AS ref ${MINE} AND mcp_refusal(o.id, $2) IS NULL ORDER BY p.created_at LIMIT ${SHOWN + 1}`, [userId, caller]);
  if (rows.length === 0) return "You have no project yet.";
  const refs = rows.slice(0, SHOWN).map((row) => row.ref);
  return `Projects you can use: ${refs.join(", ")}${rows.length > SHOWN ? " and more; call list_projects" : ""}.`;
}

/** The environment, unless its organization keeps this agent out. */
function open({ id, refusal }) {
  if (refusal) refuse("refused", refusal);
  return { id };
}

export default async function execute({ userId, scopes, action, needs, projectRef, environment, branch, runId }, ctx) {
  if (!may(scopes, action, needs)) refuse("missing_permission", `Insufficient scope: this tool requires ${action}:${needs}`);
  const caller = scopes[0];

  // A run is found by its ID when the call does not say where it is.
  if (runId && !environment && !branch) {
    const { rows } = await ctx.sql(
      `SELECT e.id, mcp_refusal(e.organization_id, $4) AS refusal FROM runs r
       JOIN environments e ON e.id = r.environment_id
       WHERE r.id = $2 AND (e.member_id IS NULL OR e.member_id IN (SELECT m.id FROM organization_members m WHERE m.user_id = $1)) AND e.project_id IN (SELECT p.id ${MINE} AND ($3::text IS NULL OR p.external_ref = $3))`,
      [userId, runId, projectRef ?? null, caller],
    );
    return open(rows[0] ?? refuse("not_found", "Run not found"));
  }

  if (!projectRef) refuse("project_required", `Pass projectRef. ${await usable(userId, caller, ctx)}`);
  const stage = environment ?? "dev";
  if (!Object.hasOwn(STAGES, stage)) refuse("invalid_params", "environment is dev, staging, prod or preview.");
  if (branch && stage !== "dev" && stage !== "preview") refuse("invalid_params", "A branch goes only with the dev or preview environment.");

  const { rows } = await ctx.sql(
    `SELECT mine.refusal, e.id FROM (SELECT p.id, m.id AS member_id, mcp_refusal(o.id, $5) AS refusal ${MINE} AND p.external_ref = $2) mine
     LEFT JOIN environments e ON e.project_id = mine.id AND e.type = $3 AND e.archived_at IS NULL
       AND e.branch_name IS NOT DISTINCT FROM $4 AND (e.member_id IS NULL OR e.member_id = mine.member_id)`,
    [userId, projectRef, STAGES[stage], stage === "dev" && branch === "default" ? null : (branch ?? null), caller],
  );
  if (!rows[0]) refuse("not_found", `Project not found. ${await usable(userId, caller, ctx)}`);
  if (!rows[0].id && !rows[0].refusal) refuse("not_found", branch ? "Branch not found. Call list_branches for those there are." : "Environment not found. Call list_environments for those there are.");
  return open(rows[0]);
}
