// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/presenters/v3/alertListRow.ts.
import type { AlertParams } from "~/internal/alert-contracts";

export type AlertListRowStatus = "needs_attention" | "active" | "inactive";

export type AlertEpisodeSummary =
  | { kind: "raised"; at: Date | string; recoveredAt?: Date | string }
  | { kind: "resolved"; at: Date | string; recoveredAt?: Date | string }
  | { kind: "stopped"; at: Date | string }
  | { kind: "expired"; at: Date | string | null };

export type AlertStateBucket = { date: number; raised: boolean };

export type AlertListRow = {
  id: string;
  name: string;
  area: string;
  conditionSummary: string;
  capabilityKey: string;
  capabilityTitle: string;
  environmentId: string;
  scope: AlertParams["scope"] | undefined;
  status: AlertListRowStatus;
  groupId: string | null;
  inactiveReason?: "completed" | "expired" | "stopped";
  lastEventAt: Date | string | null;
  notifierCount: number;
  notifierKeys?: string[];
  episode?: AlertEpisodeSummary;
  expiresAt: Date | string | null;
  lastActivityAt: Date | string;
};
