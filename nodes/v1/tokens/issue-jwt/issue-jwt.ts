// Makes a public token as POST /api/v1/auth/jwt and /api/v1/projects/:ref/:env/jwt of the original do, for a while of a day at most.
import parseDuration from "parse-duration";
import { AUDIENCE, covers, delegated, ISSUER, markOf, sha256, sign, signingKey } from "../lib/lib.mjs";

type Input = { environmentId: string; within: string[]; scopes?: string[] | null; expirationTime?: string | number | null; authorization?: string | null };
type Context = { now?: number; sql(text: string, params: unknown[]): Promise<{ rows: Record<string, any>[] }> };

const DAY = 86_400;
/** A number above this is a unix time; under it, seconds from now. */
const UNIX = 1_000_000_000;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

function endOf(time: string | number, now: number) {
  const wait = typeof time === "string" ? parseDuration(time) : null;
  const end = typeof time === "number" ? (time > UNIX ? time : now + time) : wait === null ? NaN : now + Math.floor(wait / 1000);
  if (!Number.isFinite(end)) throw fail("invalid_expiration", "Invalid expiration time");
  if (end <= now) throw fail("invalid_expiration", "Expiration time must be in the future");
  if (end - now > DAY) throw fail("invalid_expiration", "Expiration time cannot exceed 24 hours");
  return end;
}

/** The person whose token asks, as the token made for them names them, and when that one ends. */
async function person(credential: string, ctx: Context) {
  const agent = await delegated(credential, ctx);
  if (agent) return { act: { sub: agent.userId, client: agent.client, pat: markOf(agent.tokenHash) }, ends: agent.exp, most: agent.scopes };
  const hash = sha256(credential);
  const token = (await ctx.sql("SELECT user_id, CAST(extract(epoch FROM expires_at) AS bigint) AS ends FROM personal_tokens WHERE token_hash = $1", [hash])).rows[0];
  if (!token) throw fail("not_found", "No such personal token");
  return { act: { sub: token.user_id, client: "personal-access-token", pat: markOf(hash) }, ends: token.ends === null ? Infinity : Number(token.ends), most: null };
}

export default async function execute({ environmentId, within, scopes, expirationTime, authorization }: Input, ctx: Context) {
  const who = authorization ? await person(authorization.replace(/^Bearer +/i, ""), ctx) : null;
  // An agent asks for what its person could open and gets what it may; a key is told what it may not.
  const opened = who?.most ? (scopes?.length ? scopes.filter((scope) => covers(who.most!, scope)) : who.most) : scopes;
  const deniedScopes = (opened ?? []).filter((scope) => !covers(within, scope));
  if (deniedScopes.length) return { status: 403, body: { error: "Requested scopes exceed the API key's access", code: "scopes_exceed_key_access", deniedScopes } };
  const now = Math.floor((ctx.now ?? Date.now()) / 1000);
  const end = endOf(expirationTime ?? "1h", now);
  const key = await signingKey(environmentId, ctx);
  if (!key) throw fail("not_found", "No such environment");
  const claims = { sub: environmentId, pub: true, ...(opened && { scopes: opened }), ...(who && { act: who.act }), iss: ISSUER, aud: AUDIENCE, iat: now, exp: Math.min(end, who?.ends ?? Infinity) };
  return { status: 200, body: { token: sign("JWT", claims, key), ...(who && { environmentId }) } };
}
