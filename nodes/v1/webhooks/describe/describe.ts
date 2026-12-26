// An address with who listens to it, and the words a person gives an AI agent to set it up at its provider.
import type { WebhookRoutingTarget } from "../lib/core/config.ts";
import { mcpEnvironmentName, renderWebhookSetupPrompt, webhookEndpointSubscribers } from "../lib/setup-prompt.ts";
import { currentWebhookSetupPrompt } from "../lib/setup-prompt-legacy.ts";

type Shown = { id: string; declaredId: string; source: string; secretProvisioning: string; secretSet: boolean; url: string };
type Input = { endpoint: { shown: Shown; targets: WebhookRoutingTarget[]; verifier: unknown; setupPrompt: string | null; projectRef: string; environmentType: string; branch: string | null; page: string }; origin: string };

export default function execute({ endpoint: { shown, targets, verifier, setupPrompt, projectRef, environmentType, branch, page }, origin }: Input) {
  const prompt = renderWebhookSetupPrompt(
    {
      friendlyId: shown.id, declaredId: shown.declaredId, source: shown.source, secretProvisioning: shown.secretProvisioning, hasSigningSecret: shown.secretSet,
      setupPrompt: currentWebhookSetupPrompt(shown.source, setupPrompt), tenantId: null, routingTargets: targets, verifierArtifact: verifier,
    },
    { webhookUrl: shown.url, apiOrigin: origin, dashboardUrl: page, projectRef, environment: mcpEnvironmentName(environmentType), branch: branch ?? undefined },
  );
  return { body: JSON.stringify({ ...shown, subscribers: webhookEndpointSubscribers(targets), setupPrompt: prompt }) };
}
