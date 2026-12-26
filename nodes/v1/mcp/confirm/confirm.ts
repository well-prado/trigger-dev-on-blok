// A tool that changes something waits for its person: the first call says where to approve it, and the same call goes on after.
import { createHash, createHmac, randomBytes } from "node:crypto";

type Input = { tool: string; userId: string; caller: string; origin: string; target?: { environmentId?: string; projectId?: string; organizationId?: string }; about?: object; arguments?: object; note?: string | null; now?: string | null };
type Ctx = { sql: (text: string, params: unknown[]) => Promise<{ rows: any[] }>; connections?: { key?: { secret?: string } } };

const LONGEST = 64 * 1024;
const SECRET = /secret|password|token|apikey|api_key|authorization/i;
// What a person could not see on the page is written out.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]|(?! )\p{Zs}/gu;

function refuse(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}
const visible = (text: string) =>
  text.replace(INVISIBLE, (c) => {
    const code = c.codePointAt(0)!;
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });
/** The same text for the same value, however its keys are ordered. */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, one) => (one && typeof one === "object" && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));

/** A secret is shown by a mark of it, which tells two of them apart and nothing else. */
function hide(value: unknown, key: string, hidden = false): unknown {
  if (Array.isArray(value)) return value.map((one) => hide(one, key, hidden));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, hide(one, key, hidden || SECRET.test(name))]));
  return hidden && (typeof value === "string" || typeof value === "number") ? `[hidden hmac:${createHmac("sha256", key).update(String(value)).digest("hex").slice(0, 8)}]` : value;
}

const WHERE = `SELECT o.id AS organization, concat_ws(' / ', to_json(o.title), to_json(p.name), e.slug || COALESCE(' ' || to_json(e.branch_name), '')) AS name
  FROM (SELECT CAST($1 AS text) AS environment, CAST($2 AS text) AS project, CAST($3 AS text) AS organization) asked
  LEFT JOIN environments e ON e.id = asked.environment
  LEFT JOIN projects p ON p.id = COALESCE(asked.project, e.project_id)
  JOIN organizations o ON o.id = COALESCE(asked.organization, p.organization_id)`;

export default async function execute(input: Input, ctx: Ctx) {
  const { tool, userId, caller, origin, target = {}, about = {}, arguments: given = {}, note, now } = input;
  const key = ctx.connections?.key?.secret;
  if (!key) refuse("unauthorized", "the key connection has no secret field");

  const all = { ...about, ...given };
  const shown = `${visible(`${tool} ${canonical(hide(all, key))}`)}${[note, now].flatMap((said) => said?.split("\n") ?? []).map((line) => `\n${visible(line)}`).join("")}`;
  const place = Object.keys(target).length
    ? (await ctx.sql(WHERE, [target.environmentId ?? null, target.projectId ?? null, target.organizationId ?? null])).rows[0]
    : { name: "your account", organization: null };
  if (!place) refuse("not_found", "What this call is about was not found. Nothing changed.");

  // With what the person was told of what it does: when that has changed since, the call asks anew.
  const hash = createHash("sha256").update(canonical({ caller, tool, target, all, note })).digest("hex");
  const isCut = shown.length > LONGEST;
  const { rows } = await ctx.sql("SELECT id, state FROM ask_mcp_person($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    `mcpc_${randomBytes(24).toString("base64url")}`, userId, hash, tool, visible(place.name), isCut ? `${shown.slice(0, LONGEST)}…` : shown, isCut, caller.slice("token:".length), place.organization,
  ]);
  const { id, state } = rows[0];
  if (state === "DENIED") refuse("denied", `The user denied "${tool}". Do not retry unless the user asks again.`);
  if (state === "PENDING") {
    refuse("confirmation_required", `Confirmation required. Open ${origin}/mcp/confirm/${id} to approve "${tool}" for ${visible(place.name)}, then call the same tool again with identical arguments. The link is valid for 10 minutes from the first request.`);
  }
  return { id, arguments: given };
}
