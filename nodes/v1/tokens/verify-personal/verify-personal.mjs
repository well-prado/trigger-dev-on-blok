import { personal, refuse } from "../lib/lib.mjs";

export default async function execute({ credential }, ctx) {
  return (await personal(credential, ctx)) ?? refuse("Invalid or Missing PAT");
}
