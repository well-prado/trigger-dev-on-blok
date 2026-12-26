import { AUDIENCE, covers, ISSUER, sign, signingKey } from "../lib/lib.mjs";

const TIME = /^(\+|-)? ?(\d+|\d+\.\d+) ?(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)(?: (ago|from now))?$/i;
const SECONDS = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800, y: 31_557_600 };
const LONGEST = 30 * SECONDS.d;

function fail(message, code = "invalid_expiration") {
  throw Object.assign(new Error(message), { code });
}

function endOf(time, now) {
  if (typeof time === "number") return time;
  const [, sign, value, unit, way] = TIME.exec(time) ?? [];
  if (!unit || (sign && way)) fail("Invalid expiration time");
  const seconds = Math.round(Number(value) * SECONDS[unit[0].toLowerCase()]);
  return sign === "-" || way?.toLowerCase() === "ago" ? now - seconds : now + seconds;
}

export default async function execute({ environmentId, within, scopes, expirationTime, oneTimeUse, realtime }, ctx) {
  const deniedScopes = scopes.filter((scope) => !covers(within, scope));
  if (deniedScopes.length) return { status: 403, body: { error: "Requested scopes exceed the API key's access", code: "scopes_exceed_key_access", deniedScopes } };
  const now = Math.floor((ctx.now ?? Date.now()) / 1000);
  const exp = endOf(expirationTime ?? "15m", now);
  if (exp <= now) fail("Expiration time must be in the future");
  if (exp - now > LONGEST) fail("Expiration time cannot exceed 30 days");
  const key = await signingKey(environmentId, ctx);
  if (!key) fail("No such environment", "not_found");
  const claims = { sub: environmentId, pub: true, scopes, ...(oneTimeUse ? { otu: true } : {}), ...(realtime ? { realtime } : {}), iss: ISSUER, aud: AUDIENCE, iat: now, exp };
  return { status: 200, body: { token: sign("JWT", claims, key) } };
}
