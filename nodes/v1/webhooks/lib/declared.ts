// What the code of a project declares about webhooks, checked and refused as the original does it.
import { z } from "zod/v4";
import { WebhookRoutingTarget, WebhookSecretProvisioning, WebhookVerifierArtifact } from "./core/config.ts";
import { parseFilter } from "./engine/filter/index.ts";

const Declared = z.object({
  tasks: z.array(z.object({ id: z.string() })),
  webhookEndpoints: z.array(z.object({
    id: z.string(), source: z.string(), verifierArtifact: WebhookVerifierArtifact, secretProvisioning: WebhookSecretProvisioning.optional(),
    setupPrompt: z.string().max(20_000).optional(), metadata: z.record(z.string(), z.unknown()).optional(),
  })),
  webhookSubscribers: z.array(z.object({ endpointId: z.string(), target: WebhookRoutingTarget })).default([]),
});
const MOST_SUBSCRIBERS = 25;

const refuse = (message: string) => {
  throw Object.assign(new Error(message), { code: "invalid_webhooks" });
};

const taskOf = (target: WebhookRoutingTarget) => (target.type === "task" ? target.taskId : target.taskIdentifier);

function checkFilters(endpointId: string, target: WebhookRoutingTarget) {
  for (const field of ["startOn", "filter"] as const) {
    const expression = field === "filter" ? target.filter : target.type === "session" ? target.startOn : undefined;
    if (!expression) continue;
    try {
      parseFilter(expression);
    } catch (error) {
      refuse(`Webhook subscriber "${target.id}" on endpoint "${endpointId}" has an invalid ${field}: ${(error as Error).message}`);
    }
  }
}

/** The addresses to store, as JSON; null when the CLI said nothing of webhooks. */
export function readDeclared(metadata: unknown): string | null {
  if ((metadata as { webhookEndpoints?: unknown }).webhookEndpoints == null) return null;
  const said = Declared.safeParse(metadata);
  if (!said.success) return refuse("Invalid body") as never;
  const { tasks, webhookEndpoints: endpoints, webhookSubscribers: subscribers } = said.data;
  const targets = new Map<string, WebhookRoutingTarget[]>();
  for (const { id, verifierArtifact: verifier } of endpoints) {
    if (targets.has(id)) refuse(`Webhook endpoint "${id}" is declared more than once`);
    targets.set(id, []);
    if (id.startsWith("wh_")) refuse(`Webhook endpoint id "${id}" can't start with "wh_": that prefix is reserved for the ids Trigger.dev generates`);
    if ("config" in verifier && verifier.config.scheme === "url-secret" && verifier.config.placement === "path") {
      refuse(`Webhook endpoint "${id}" uses url-secret verification with path placement, which cannot be verified on the hosted ingress URL. Use query placement or a header-based scheme.`);
    }
  }
  for (const { endpointId, target } of subscribers) {
    const there = targets.get(endpointId) ?? (refuse(`Webhook subscriber "${target.id}" references unknown endpoint "${endpointId}"`) as never);
    if (there.some(({ id }) => id === target.id)) refuse(`Webhook endpoint "${endpointId}" has more than one subscriber with id "${target.id}"`);
    checkFilters(endpointId, target);
    there.push(target);
  }
  for (const [id, { length }] of targets) if (length > MOST_SUBSCRIBERS) refuse(`Webhook endpoint "${id}" has ${length} subscribers; the limit is ${MOST_SUBSCRIBERS}`);
  const known = new Set(tasks.map(({ id }) => id));
  for (const [id, listening] of targets) {
    for (const target of listening) if (!known.has(taskOf(target))) refuse(`Webhook subscriber "${target.id}" on endpoint "${id}" routes to unknown task "${taskOf(target)}"`);
  }
  return JSON.stringify(endpoints.map(({ id, source, verifierArtifact, secretProvisioning = "either", setupPrompt, metadata = {} }) =>
    ({ id, source, targets: targets.get(id), verifier: verifierArtifact, metadata, secretProvisioning, setupPrompt })));
}
