import { environment, refuse } from "../lib/lib.mjs";

export default async function execute({ credential, headers, ip }, ctx) {
  return (await environment(credential, ctx, { headers, ip })) ?? refuse("Invalid API key");
}
