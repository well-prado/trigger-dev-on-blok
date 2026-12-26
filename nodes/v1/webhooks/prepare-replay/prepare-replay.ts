// Sends an event again: to those who would take it now, or to one of them whatever its filter says.
import { may } from "../../tokens/lib/lib.mjs";
import { endpointSaid, newDeliveryId, route, type Endpoint, type Headers } from "../lib/events.ts";

type Input = { endpoint: Endpoint; delivery: { externalId: string; event: unknown; headers: Headers; bodyHash: string }; scopes?: string[]; target?: string | null };

const refuse = (code: string, message: string) => {
  throw Object.assign(new Error(message), { code });
};

export default function execute({ endpoint, delivery: { externalId, event, headers, bodyHash }, scopes = [], target }: Input, ctx: any) {
  const now = ctx.now ?? Date.now();
  const id = newDeliveryId(now);
  if (target && !endpoint.targets.some((one) => one.id === target)) refuse("not_found", `The endpoint has no subscriber "${target}".`);
  const targets = route(endpoint, { delivery: id, externalId, event, headers }, now, target ?? undefined);
  // It starts runs, so its caller must be one who may.
  const denied = targets.filter((one) => !("status" in one && one.status === "filtered")).flatMap(({ id: name }) => {
    const one = endpoint.targets.find((there) => there.id === name)!;
    const task = one.type === "task" ? one.taskId : one.taskIdentifier;
    if (!may(scopes, "trigger", `tasks:${task}`)) return [task];
    return one.type === "session" && !may(scopes, "write", "sessions") ? [`sessions (for ${name})`] : [];
  });
  if (denied.length > 0) refuse("not_allowed", `Replaying this delivery needs permissions you don't have: ${[...new Set(denied)].join(", ")}`);
  const came = { id, key: `replay:${id.slice(4)}`, externalId, isTest: false, event, headers, bodyHash, endpoint: endpointSaid(endpoint), targets, hadWaiters: false, wanted: [], passing: [], status: 200, accepted: "delivery" };
  return { id, came: JSON.stringify(came) };
}
