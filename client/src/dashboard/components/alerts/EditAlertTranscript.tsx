// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/EditAlertTranscript.tsx.

export type EditAlertPrefill = {
  alertId: string;
  name: string;
  conditionSummary: string;
  scopeSummary?: string;
  notifiers: { key: string; label?: string }[];
  expiresAt?: string | null;
  /** Group alert: also choose when the group fires. */
  compositeMode?: "any" | "all";
  /** Inactive alert: review expiry and notifiers, then save activates it. */
  activate?: boolean;
};
