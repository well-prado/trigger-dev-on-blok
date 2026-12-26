import { chosen, environment, publicToken, refuse } from "../lib/lib.mjs";

export default async function execute({ credential, headers, ip }, ctx) {
  return (await chosen(credential, headers, ctx)) ?? (await environment(credential, ctx, { headers, ip })) ?? (await publicToken(credential, ctx)) ?? refuse("Invalid API key");
}
