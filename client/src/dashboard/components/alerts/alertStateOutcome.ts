// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertStateOutcome.ts.

export type AlertEpisode = {
  raisedAt: Date | null;
  recoveredAt: Date | null;
  outcome: "raised" | "recovered" | null;
};
