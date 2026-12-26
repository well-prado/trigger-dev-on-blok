import { person, refuse } from "../lib/lib.mjs";

export default async function execute({ credential }, ctx) {
  return (await person(credential, ctx)) ?? refuse("Invalid or Missing PAT");
}
