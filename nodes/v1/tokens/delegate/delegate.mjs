import { delegate, refuse, sha256 } from "../lib/lib.mjs";

const HOUR = 3600;

export default async function execute({ authorization, tokenId, scopes, client, seconds, audience }, ctx) {
  const { rows } = await ctx.sql(
    `SELECT id, user_id, token_hash, CAST(extract(epoch FROM LEAST(expires_at, COALESCE(last_used_at, created_at) + make_interval(secs => idle_timeout_seconds))) AS bigint) AS ends
     FROM personal_tokens WHERE ${tokenId ? "id" : "token_hash"} = $1`,
    [tokenId ?? sha256((authorization ?? "").replace(/^Bearer +/i, ""))],
  );
  const from = rows[0] ?? refuse("No such personal token", "not_found");
  const now = Math.floor((ctx.now ?? Date.now()) / 1000);
  const left = from.ends === null ? Infinity : Number(from.ends) - now;
  const expiresInSeconds = Math.max(1, Math.min(seconds ?? HOUR, left));
  const claims = { sub: from.user_id, act: { client: client ?? "personal-access-token", pat: from.id }, ...(scopes && { cap: scopes }), ...(audience && { aud: audience }), iat: now, exp: now + expiresInSeconds };
  return { token: delegate(claims, from.token_hash), expiresInSeconds };
}
