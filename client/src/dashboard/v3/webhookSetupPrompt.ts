// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/webhookSetupPrompt.ts.
import type { WebhookRoutingTarget } from "@trigger.dev/core/v3";

/** How the dashboard names a subscriber: a webhook() task, an agent's chat.event, or a channel. */
export function webhookSubscriberKind(target: WebhookRoutingTarget): string {
  if (target.type === "task") return "Task";
  return target.deliverAs === "message" ? "Channel" : "Agent event";
}
