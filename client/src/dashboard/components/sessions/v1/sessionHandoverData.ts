// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/sessions/v1/sessionHandoverData.ts.

/** A run of a session, as a handover names it. */
export type HandoverRun = { friendlyId: string; version: string | null };

/**
 * A reply that moved to another run partway through: recorded on the SessionRun row of the run
 * that continued it. `reason` is that row's reason (`skew-threshold`, or `upgrade` for
 * `chat.requestUpgrade()`).
 */
export type SessionHandover = {
  afterSteps: number;
  messageId?: string;
  thresholdVersion?: string;
  reason: string;
  at: string;
  from: HandoverRun | null;
  to: HandoverRun;
};

export function handoverWhy(handover: Pick<SessionHandover, "reason" | "thresholdVersion">) {
  if (handover.reason === "upgrade") return "chat.requestUpgrade()";
  return handover.thresholdVersion
    ? `skew protection threshold ${handover.thresholdVersion}`
    : "skew protection threshold";
}
