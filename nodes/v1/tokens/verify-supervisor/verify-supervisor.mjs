import { refuse, supervisor } from "../lib/lib.mjs";

export default async function execute({ credential }, ctx) {
  return (await supervisor(credential, ctx)) ?? refuse("Invalid or missing worker token");
}
