import { environment, may, refuse, sha256, supervisor } from "../../tokens/lib/lib.mjs";

export default async function execute({ namespace, headers, ip }, ctx) {
  const credential = String(headers.authorization ?? "").replace(/^Bearer /, "");
  if (namespace === "/worker") return (await supervisor(credential, ctx)) ? { session: { environmentId: null } } : refuse("Invalid or missing worker token");
  const caller = await environment(credential, ctx, { headers, ip });
  if (!caller || !may(caller.scopes, "write", "devWorkers")) refuse("Invalid API key");
  const sql = `SELECT e.type, (SELECT floor(extract(epoch FROM expires_at) * 1000) FROM session_keys WHERE key_hash = $2) AS ends FROM environments e WHERE e.id = $1`;
  const { type, ends } = (await ctx.sql(sql, [caller.subject, sha256(credential)])).rows[0];
  if (type !== "DEVELOPMENT") refuse("Invalid API key");
  return { session: { environmentId: caller.subject }, ...(ends === null ? {} : { expiresAt: Number(ends) }) };
}
