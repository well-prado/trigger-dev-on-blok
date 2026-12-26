// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/webhookEndpoints/v1/EndpointStatus.tsx.
import type { WebhookEndpointStatus } from "~/data.gen";

const ENDPOINT_STATUS_COLOR: Record<WebhookEndpointStatus, string> = {
  ACTIVE: "#28BF5C",
  INACTIVE: "#878C99",
  DELETING: "#F59E0B",
};

const ENDPOINT_STATUS_LABEL: Record<WebhookEndpointStatus, string> = {
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  DELETING: "Deleting",
};

export function EndpointStatusBadge({ status }: { status: WebhookEndpointStatus }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        className="size-2 rounded-full"
        style={{ backgroundColor: ENDPOINT_STATUS_COLOR[status] }}
      />
      <span>{ENDPOINT_STATUS_LABEL[status]}</span>
    </span>
  );
}
