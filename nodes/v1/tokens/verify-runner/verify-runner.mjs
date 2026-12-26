import { environment, refuse, supervisor } from "../lib/lib.mjs";

export default async function execute({ credential, headers, ip }, ctx) {
  const { subject, tenantId, roles } = (await supervisor(credential, ctx)) ?? (await environment(credential, ctx, { headers, ip })) ?? refuse("Invalid or missing token");
  return { subject, tenantId, roles };
}
