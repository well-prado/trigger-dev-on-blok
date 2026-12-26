// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks.deliveries.live.ts.
import type { ListedWebhookDelivery } from "~/data.gen";

export type LiveDeliveryFields = {
  friendlyId: string;
  status: ListedWebhookDelivery["status"];
  errorMessage: string | null;
  processedAt: Date | null;
};
