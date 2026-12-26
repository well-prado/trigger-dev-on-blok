// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/errorAlertPrefill.ts.
import type { AlertDraftPrefillParams } from "~/utils/pathBuilder";

export const NEW_ERROR_ALERT_PREFILL: AlertDraftPrefillParams = {
  capability: "errors.new",
  scope: "all",
};

export function errorGroupAlertPrefill(
  taskIdentifier: string,
  fingerprint: string
): AlertDraftPrefillParams {
  return {
    capability: "errors.occurred_again",
    scope: { type: "errorGroup", taskIdentifier, fingerprint },
  };
}
