// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertDetailEpisode.ts.
import type { AlertEpisode } from "~/components/alerts/alertStateOutcome";

export function absenceSilenceStart(alert: {
  status: { status: string };
  episode: AlertEpisode;
  windowSec?: number;
}): Date | null {
  const { raisedAt, recoveredAt } = alert.episode;
  if (alert.status.status !== "needs_attention" || !raisedAt || recoveredAt) return null;
  return new Date(raisedAt.getTime() - (alert.windowSec ?? 0) * 1000);
}
