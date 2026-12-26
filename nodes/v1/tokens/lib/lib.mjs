// Who a credential belongs to and what it opens. A credential is looked up by its SHA-256, never stored or logged.
import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";

const PERSONAL = /^tr_pat_[0-9a-z]{40}$/;
const ENVIRONMENT = /^tr_(dev|stg|prod|preview)_[0-9A-Za-z]{24}$/;
const SESSION = /^tr_(dev|stg|prod|preview)_sk_[0-9A-Za-z]{24}$/;
const SUPERVISOR = /^tr_wgt_[0-9A-Za-z]{40}$/;
const RUN_TOKEN = /^([\w-]+)\.([\w-]+)\.([\w-]+)$/;
const header = (type) => Buffer.from(JSON.stringify({ alg: "HS256", typ: type })).toString("base64url");

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

export function refuse(message, code = "unauthorized") {
  throw Object.assign(new Error(message), { code });
}

const USABLE = `revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
  AND (idle_timeout_seconds IS NULL OR COALESCE(last_used_at, created_at) > now() - make_interval(secs => idle_timeout_seconds))`;

// `rateLimit` says whose allowance of blok.json's `rateLimits` a call spends.
/** The user of a live personal access token, or null. Notes its use at most every 5 minutes. */
export async function personal(credential, ctx) {
  if (!PERSONAL.test(credential)) return null;
  const { rows } = await ctx.sql(
    `SELECT id, user_id, COALESCE(last_used_at < now() - interval '5 minutes', true) AS stale, is_locked_out(user_id) AS locked_out
     FROM personal_tokens
     WHERE token_hash = $1 AND ${USABLE}`,
    [sha256(credential)],
  );
  const token = rows[0];
  if (!token) return null;
  if (token.locked_out) refuse("Your organization requires multi-factor authentication. Set it up on the Security page of your account and try again.");
  if (token.stale) await ctx.sql("UPDATE personal_tokens SET last_used_at = now() WHERE id = $1", [token.id]);
  return { subject: token.user_id, tenantId: null, roles: ["personal"], scopes: ["admin"], rateLimit: { key: `token:${token.id}` } };
}

// A short token that a person makes from theirs, for an agent to act as them: tr_uat_<signed claims>.
const DELEGATED = "tr_uat_";

/** Signed with the hash of the personal token it comes from, so it ends with it. */
export const delegate = (claims, tokenHash) => DELEGATED + sign("JWT", { kind: "user-actor", ...claims }, tokenHash);

/** What a live delegated token says: whose it is, for what client, what it opens and when it ends. Null when it is another kind. One made for the MCP server opens nothing else, and nothing else opens that. */
export async function delegated(credential, ctx, forAgents = false) {
  if (!credential.startsWith(DELEGATED)) return null;
  const token = decode(credential.slice(DELEGATED.length));
  const { kind, sub, act, cap, exp, aud } = token?.claims ?? {};
  const wrong = () => refuse("Invalid user-actor token");
  if (kind !== "user-actor" || typeof act?.pat !== "string" || expired(token.claims, ctx) || forAgents !== (aud !== undefined)) wrong();
  const { rows } = await ctx.sql(`SELECT user_id, token_hash, is_locked_out(user_id) AS locked_out FROM personal_tokens WHERE id = $1 AND user_id = $2 AND ${USABLE}`, [act.pat, String(sub)]);
  if (!rows[0] || rows[0].locked_out || !signedWith(token, rows[0].token_hash)) wrong();
  // Without a list of its own it only reads.
  return { userId: rows[0].user_id, tokenId: act.pat, tokenHash: rows[0].token_hash, client: String(act.client), scopes: Array.isArray(cap) && cap.length ? cap.map(String) : ["read:all"], exp };
}

/** The person of a personal token or of one made from it, or null. */
export async function person(credential, ctx) {
  const made = await delegated(credential, ctx);
  if (!made) return personal(credential, ctx);
  // The tokens made from one share one allowance: an agent asks for a new one at each turn.
  return { subject: made.userId, tenantId: null, roles: ["personal"], scopes: made.scopes, rateLimit: { key: `made-from:${made.tokenId}` } };
}

/**
 * The person an agent acts for: by their personal token, which opens all, or by what it got when they let it in, which
 * opens what they agreed to. The first scope, `token:<id>`, says which token it is. Null when it is another kind.
 */
export async function agent(credential, ctx) {
  const mine = await delegated(credential, ctx, true);
  if (!mine) {
    const token = await personal(credential, ctx);
    return token && { ...token, scopes: [token.rateLimit.key, ...token.scopes] };
  }
  await ctx.sql("UPDATE personal_tokens SET last_used_at = now() WHERE id = $1 AND COALESCE(last_used_at < now() - interval '5 minutes', true)", [mine.tokenId]);
  const key = `token:${mine.tokenId}`;
  return { subject: mine.userId, tenantId: null, roles: ["connection"], scopes: [key, ...mine.scopes], rateLimit: { key } };
}

const live = (join = "") => `FROM environments e
     JOIN projects p ON p.id = e.project_id AND p.deleted_at IS NULL
     JOIN organizations o ON o.id = e.organization_id AND o.deleted_at IS NULL
     ${join}
     WHERE e.archived_at IS NULL`;

// The keys of an environment open its branches too, and all of them share one allowance.
const caller = (env, scopes = ["admin"], pays = env?.parent_id ?? env?.id) =>
  env ? { subject: env.id, tenantId: env.organization_id, roles: ["environment"], scopes, rateLimit: { key: pays } } : null;
const ENV = "e.id, e.organization_id, e.type, e.branch_name, e.parent_id";

/**
 * The environment of a secret key, of a session of the CLI or of a run's own token, or null. The keys of the preview
 * environment and of a development one open their branches too: `x-trigger-branch` says which. The preview one is
 * worked in only through a branch, unless `above`, which is for making and archiving them. `ip` is where the call comes from.
 */
export async function environment(credential, ctx, { headers, ip } = {}, above = false) {
  if (ENVIRONMENT.test(credential)) {
    // A replaced key goes on for a day. The one that is there now is looked for first, by its index alone.
    const hash = sha256(credential);
    const old = "JOIN replaced_root_keys r ON r.environment_id = e.id AND r.expires_at > now()";
    const of = async (text) => (await ctx.sql(text, [hash])).rows[0];
    // No one is shown the key that a branch's row holds, so it opens nothing.
    const env = (await of(`SELECT ${ENV} ${live()} AND e.parent_id IS NULL AND e.api_key_hash = $1`)) ?? (await of(`SELECT ${ENV} ${live(old)} AND r.key_hash = $1`));
    return env ? caller(await branchOf(env, headers, ctx, above)) : null;
  }
  if (SESSION.test(credential)) {
    const sql = `SELECT ${ENV}, k.scopes ${live("JOIN session_keys k ON k.environment_id = e.id AND k.expires_at > now()")} AND k.key_hash = $1`;
    const env = (await ctx.sql(sql, [sha256(credential)])).rows[0];
    if (!env) return added(credential, ctx, { headers, ip }, above);
    if (env.type !== "DEVELOPMENT") return caller(await branchOf(env, headers, ctx, above), env.scopes);
    // A session of `trigger dev` is for the branch it was opened in and no other.
    if (!same(env, headers)) refuse("Invalid dev session for this branch");
    return caller(env, env.scopes);
  }
  return ofRun(credential, ctx, headers);
}

/** The branch that the headers name, null for none, or "" for a name that says nothing. */
function asked(env, headers) {
  const said = headers?.["x-trigger-branch"];
  const branch = said === undefined ? null : branchName(said);
  return env.type === "DEVELOPMENT" && branch === "default" ? null : branch;
}
const same = (env, headers) => asked(env, headers) === env.branch_name;

/** The branch of an environment that the headers name, or the environment itself. */
async function branchOf(env, headers, ctx, above) {
  if (env.type !== "PREVIEW" && env.type !== "DEVELOPMENT") return env;
  const branch = asked(env, headers);
  if (!branch) return env.type === "PREVIEW" && !above ? refuse("x-trigger-branch header required for preview env") : env;
  const { rows } = await ctx.sql(`SELECT ${ENV} FROM environments e WHERE e.parent_id = $1 AND e.branch_name = $2 AND e.archived_at IS NULL`, [env.id, branch]);
  return rows[0] ?? refuse("No matching branch env");
}

/** The environment of a key made beside its root one, or null. Notes its use at most every 5 minutes. */
async function added(credential, ctx, { headers, ip }, above) {
  const join = "JOIN environment_keys k ON k.environment_id = e.id AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())";
  const sql = `SELECT ${ENV}, k.id AS key_id, COALESCE(k.last_used_at < now() - interval '5 minutes', true) AS stale, is_ip_allowed(k.allowed_ips, $2) AS allowed ${live(join)} AND k.key_hash = $1`;
  const env = (await ctx.sql(sql, [sha256(credential), ip ?? null])).rows[0];
  // Refused as one that nobody knows: to say more would tell that the key is good.
  if (!env?.allowed) return null;
  const branch = await branchOf(env, headers, ctx, above);
  if (env.stale) await ctx.sql("UPDATE environment_keys SET last_used_at = now(), last_used_ip = $2 WHERE id = $1", [env.key_id, ip ?? null]);
  return caller(branch);
}

const STAGES = { dev: "DEVELOPMENT", staging: "STAGING", preview: "PREVIEW", prod: "PRODUCTION" };
const BRANCH_KINDS = /^refs\/(heads|remotes|tags|pull|merge|release)\//;
const branchName = (said) => (/^refs\//.test(said) && !BRANCH_KINDS.test(said) ? "" : said.replace(BRANCH_KINDS, ""));
// The names git takes, but for a few that the original lets through.
const NO_BRANCH = /[ ~^:?*[\\\x00-\x1f\x7f]|^\/|\/$|\/\/|\.\.|@\{|\.lock$|^$/;

/** The environment that a personal token means with the headers beside it, or null when the credential is another kind. */
export async function chosen(credential, headers, ctx) {
  if (!headers || !credential.startsWith("tr_pat_")) return null;
  const { "x-trigger-project-ref": ref, "x-trigger-environment": stage, "x-trigger-branch": said } = headers;
  if (!ref || !Object.hasOwn(STAGES, stage ?? "")) refuse("Specify a project ref and environment", "target_required");
  const branch = said === undefined ? null : branchName(said);
  if (branch !== null && stage !== "dev" && stage !== "preview") refuse("A branch requires the dev or preview environment", "invalid_branch");
  if (branch !== null && NO_BRANCH.test(branch)) refuse("Invalid branch", "invalid_branch");
  if (branch === null && stage === "preview") refuse("Specify a preview branch", "invalid_branch");

  const user = (await personal(credential, ctx)) ?? refuse("Invalid PAT");
  const { rows } = await ctx.sql(
    `SELECT e.id, e.parent_id, p.organization_id
     FROM projects p
     JOIN organizations o ON o.id = p.organization_id AND o.deleted_at IS NULL
     LEFT JOIN organization_members m ON m.organization_id = o.id AND m.user_id = $2
     LEFT JOIN environments e ON e.project_id = p.id AND e.archived_at IS NULL AND e.type = $3 AND e.branch_name IS NOT DISTINCT FROM $4
       AND m.id IS NOT NULL AND (e.type <> 'DEVELOPMENT' OR e.member_id = m.id)
     WHERE p.external_ref = $1 AND p.deleted_at IS NULL`,
    [ref, user.subject, STAGES[stage], stage === "dev" && branch === "default" ? null : branch],
  );
  if (!rows[0]) refuse("Project not found", "project_not_found");
  return caller(rows[0].id && rows[0]) ?? refuse("Environment not found", "environment_not_found");
}

/** The group of a supervisor's token, or null. One that was replaced still counts until its time is over. */
export async function supervisor(credential, ctx) {
  if (!SUPERVISOR.test(credential)) return null;
  const sql = "SELECT group_id, is_child FROM worker_group_tokens WHERE token_hash = $1 OR (previous_hash = $1 AND previous_until > now())";
  const token = (await ctx.sql(sql, [sha256(credential)])).rows[0];
  return token ? { subject: token.group_id, tenantId: null, roles: [token.is_child ? "child-supervisor" : "supervisor"] } : null;
}

// Signed with the hash of the environment's key, which only the database holds: a new key ends every token.
const signature = (text, keyHash) => createHmac("sha256", keyHash).update(text).digest();

export function sign(type, claims, keyHash) {
  const text = `${header(type)}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
  return `${text}.${signature(text, keyHash).toString("base64url")}`;
}

/** The three parts of a token and what its middle one says, unchecked. Null when it is no token. */
export function decode(credential) {
  const [, head, body, signed] = RUN_TOKEN.exec(credential) ?? [];
  if (!head) return null;
  const json = (part) => JSON.parse(Buffer.from(part, "base64url").toString());
  try {
    const [type, claims] = [json(head), json(body)];
    return claims && typeof claims === "object" ? { type: type ?? {}, claims, text: `${head}.${body}`, signed: Buffer.from(signed, "base64url") } : null;
  } catch {
    return null;
  }
}

const signedWith = (token, key) => {
  const wanted = signature(token.text, key);
  return token.signed.length === wanted.length && timingSafeEqual(token.signed, wanted);
};
const expired = (claims, ctx) => !(claims.exp * 1000 > (ctx.now ?? Date.now()));

async function ofRun(credential, ctx, headers) {
  const token = decode(credential);
  if (!token || token.type.typ !== "run+jwt" || typeof token.claims.environment_id !== "string" || expired(token.claims, ctx)) return null;
  const env = await withKey(token.claims.environment_id, ctx);
  if (!env) return null;
  // A run that was going on when its environment got a new key finishes with the token it has.
  const signed = signedWith(token, env.api_key_hash) || (await replaced(env.root_id, ctx)).some((key) => signedWith(token, key.key_hash));
  if (signed && headers?.["x-trigger-branch"] && (env.type === "PREVIEW" || env.type === "DEVELOPMENT") && !same(env, headers)) {
    refuse("x-trigger-branch does not match the run token environment");
  }
  return signed ? caller(env, ["admin"], env.id) : null;
}

// What is signed for a branch is signed with the key of the environment above, the only one that its code knows.
const withKey = async (id, ctx) =>
  (await ctx.sql(`SELECT ${ENV}, r.id AS root_id, r.api_key_hash, r.api_key_sealed ${live("JOIN environments r ON r.id = COALESCE(e.parent_id, e.id)")} AND e.id = $1`, [id])).rows[0];

/** What the tokens of an environment are signed with, or null when there is no such environment. */
export async function signingKey(id, ctx) {
  const { rows } = await ctx.sql("SELECT r.api_key_hash FROM environments e JOIN environments r ON r.id = COALESCE(e.parent_id, e.id) WHERE e.id = $1", [id]);
  return rows[0]?.api_key_hash ?? null;
}

const replaced = async (id, ctx) =>
  (await ctx.sql("SELECT key_hash, key_sealed, expires_at > now() AS live FROM replaced_root_keys WHERE environment_id = $1 ORDER BY replaced_at DESC LIMIT 20", [id])).rows;

export const ISSUER = "https://id.trigger.dev";
export const AUDIENCE = "https://api.trigger.dev";

/** The environment a public token (what a browser holds) was made for and the scopes it opens, or null when it is none. */
export async function publicToken(credential, ctx) {
  const token = decode(credential);
  if (token?.claims.pub !== true) return null;
  const { claims, type } = token;
  const env = typeof claims.sub === "string" ? await withKey(claims.sub, ctx) : null;
  if (!env) refuse("Invalid Public Access Token");
  const meant = type.alg === "HS256" && claims.iss === ISSUER && [claims.aud].flat().includes(AUDIENCE) && !expired(claims, ctx);
  // This server signs with the hash of the key; the SDK, on its own, with the key itself.
  const by = (hash, sealed) => signedWith(token, hash) || signedWith(token, unseal(sealed, ctx.connections.key.secret));
  const signed = meant && (by(env.api_key_hash, env.api_key_sealed) || (await replaced(env.root_id, ctx)).some((key) => key.live && by(key.key_hash, key.key_sealed)));
  if (!signed) refuse("Public Access Token is invalid");
  const scopes = Array.isArray(claims.scopes) ? claims.scopes.filter((scope) => typeof scope === "string") : [];
  // Who it was made for counts only when this server signed it: the key itself can write any name.
  const person = signedWith(token, env.api_key_hash) ? claims.act : undefined;
  if (person && !(await stillPersons(person, ctx))) refuse("Public Access Token is invalid");
  const rateLimit = { name: "public-token", key: person ? `person:${env.id}:${person.sub}` : sha256(credential) };
  return { subject: env.id, tenantId: env.organization_id, roles: person ? ["public", "person"] : ["public"], scopes, rateLimit };
}

/** What stands for a personal token in the tokens made from it. */
export const markOf = (tokenHash) => sha256(tokenHash).slice(0, 32);

/** Whether the personal token it was made from is still good: it ends with it. */
async function stillPersons({ sub, pat }, ctx) {
  const { rows } = await ctx.sql("SELECT token_hash FROM personal_tokens WHERE user_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())", [String(sub)]);
  return rows.some((token) => markOf(token.token_hash) === pat);
}

/** What `crypto/encrypt@1` sealed: `<key id>.<nonce, text and tag>`. */
function unseal(sealed, secret) {
  const bytes = Buffer.from(sealed.slice(sealed.indexOf(".") + 1), "base64url");
  const key = Buffer.from(secret, /^[0-9a-f]{64}$/i.test(secret) ? "hex" : "base64");
  const opened = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)).setAuthTag(bytes.subarray(-16));
  return Buffer.concat([opened.update(bytes.subarray(12, -16)), opened.final()]).toString();
}

/** `read:runs:run_1` in its parts; the id may hold colons. Null when it says nothing. */
function parse(scope) {
  const [action, type, ...rest] = scope.split(":");
  const id = rest.length ? rest.join(":") : undefined;
  if (!action || (id !== undefined && !id.trim()) || (!type && action !== "admin")) return null;
  return { action, type: type || undefined, id };
}
/** Whether scopes that hold `within` may give this one away. */
export function covers(within, scope) {
  const { action, type = "all", id } = parse(scope) ?? {};
  return action !== undefined && may(within, action, id === undefined ? type : `${type}:${id}`);
}

// What who may write may also do.
const WRITES = new Set(["trigger", "batchTrigger", "update"]);
/** Whether the scopes let an action on something, named `runs` or `runs:run_1`. */
export function may(scopes, action, resource) {
  const [type] = resource.split(":", 1);
  const id = resource.slice(type.length + 1);
  return scopes.some((scope) => {
    const given = parse(scope);
    if (!given) return false;
    if (given.action === "admin" && !given.type) return true;
    if (given.action !== action && given.action !== "*" && !(given.action === "write" && WRITES.has(action))) return false;
    return given.type === "all" || (given.type === type && (given.id === undefined || given.id === id));
  });
}

/** Refuses unless the scopes let the action on one of `any`, or on each one of `every`. */
export function need(scopes, action, any, every = [], terse = false) {
  if (any.some((one) => may(scopes, action, one)) || (every.length > 0 && every.every((one) => may(scopes, action, one)))) return;
  if (terse) throw Object.assign(new Error("Unauthorized"), { code: "forbidden" });
  const names = (list) => [...new Set(list.map((one) => `${action}:${one.split(":", 1)[0]}`))];
  const each = names(every).join(" and ");
  const missing = every.length && any.length ? [`(${each})`, ...names(any)].join(" or ") : every.length ? each : names(any).join(" or ");
  throw Object.assign(new Error(`Unauthorized. Missing permission: ${missing}`), { code: "missing_permission" });
}
