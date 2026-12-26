import { sign, signingKey } from "../lib/lib.mjs";

export default async function execute({ environmentId, type, claims, expiresInSeconds }, ctx) {
  const key = await signingKey(environmentId, ctx);
  if (!key) throw Object.assign(new Error("No such environment"), { code: "not_found" });
  const now = Math.floor((ctx.now ?? Date.now()) / 1000);
  return { token: sign(type, { ...claims, iat: now, exp: now + expiresInSeconds }, key) };
}
