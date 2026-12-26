import { environment, personal, refuse } from "../lib/lib.mjs";

export default async function execute({ credential, headers, ip }, ctx) {
  return (await personal(credential, ctx)) ?? (await environment(credential, ctx, { headers, ip }, true)) ?? refuse("Invalid or Missing Access Token");
}
