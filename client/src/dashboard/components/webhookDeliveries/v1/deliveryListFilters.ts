// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/webhookDeliveries/v1/deliveryListFilters.ts.
import type { WebhookDeliveryStatus } from "~/data.gen";

/** Every delivery status, in the order the status filter lists them. */
export const DELIVERY_STATUS_FILTERS = [
  "SUCCEEDED",
  "FAILED",
  "PROCESSING",
  "PENDING",
  "FILTERED",
  "UNMATCHED",
] as const satisfies readonly WebhookDeliveryStatus[];

export const LIVE_DELIVERY_MODE = "live";
export const TEST_DELIVERY_MODE = "test";

/** The URL params the deliveries filters own: the live poll forwards them, so its count matches. */
export const DELIVERY_FILTER_PARAMS = ["statuses", "mode", "deliveryId"] as const;
