import { mayUse, prepare } from "../options/options.mjs";

export default async function execute({ environmentId, role, ...input }, ctx) {
  if (!mayUse(input.payload, input.options, environmentId, role === "public")) {
    throw Object.assign(new Error("Stored payloads require an unrestricted private API key or a payload this credential uploaded"), { code: "stored_payload" });
  }
  return prepare(input, ctx.now ?? Date.now());
}
