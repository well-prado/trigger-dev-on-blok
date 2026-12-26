import { agent, refuse } from "../lib/lib.mjs";

export default async function execute({ credential }, ctx) {
  return (await agent(credential, ctx)) ?? refuse("Invalid or missing token");
}
