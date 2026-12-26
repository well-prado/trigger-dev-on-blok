import { delegated, sha256 } from "../../tokens/lib/lib.mjs";

export default async function execute({ token }, ctx) {
  if (!token) return { tokenId: null };
  const signed = await delegated(token, ctx, true).catch((error) => (error.code === "unauthorized" ? { tokenId: null } : Promise.reject(error)));
  if (signed) return { tokenId: signed.tokenId };
  const { rows } = await ctx.sql("SELECT token_id FROM oauth_refresh_tokens WHERE token_hash = $1", [sha256(token)]);
  return { tokenId: rows[0]?.token_id ?? null };
}
