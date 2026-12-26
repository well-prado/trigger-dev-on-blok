// From apps/webapp/app/v3/services/alerts/engine/evaluateAlertGroup.server.ts of Trigger.dev 4.9.10 (Apache-2.0); its members are given to it.
import { conditionSchema, getCapability } from "./contracts/index.ts";
import type { Alert } from "./alert.ts";
import { resolveAlertCapability } from "./query-alerts/resolve.ts";
import { alertDisplayName } from "./shown.ts";
import type { BindingResult } from "./step.ts";

type MemberOutcome = "met" | "not_met" | "unavailable";

export type GroupMember = MemberRow & Pick<Alert, "id" | "name">;

type MemberRow = Pick<
  Alert,
  | "lifecycle"
  | "expiresAt"
  | "observedCondition"
  | "capabilityKey"
  | "query"
  | "params"
  | "condition"
> & {
  evaluatorState: unknown;
};

function memberOutcome(
  member: MemberRow,
  now: Date,
  group: { cadenceSec: number; resolvedAt: Date | null }
): MemberOutcome {
  if (member.lifecycle !== "active") return "unavailable";
  if (member.expiresAt && member.expiresAt.getTime() <= now.getTime()) return "unavailable";
  if ((member.evaluatorState as { lastError?: unknown } | null)?.lastError) return "unavailable";
  if ((member.condition as { kind?: string } | null)?.kind === "occurrence") {
    const cadenceSec = Math.max(
      resolveAlertCapability(member)?.capability.minCadenceSec ??
        getCapability(member.capabilityKey)?.minCadenceSec ??
        0,
      group.cadenceSec
    );
    const seenAt = Date.parse(
      (member.evaluatorState as { occurrenceSeenAt?: string } | null)?.occurrenceSeenAt ?? ""
    );
    const since = Math.max(
      now.getTime() - cadenceSec * 2 * 1000,
      (group.resolvedAt?.getTime() ?? -Infinity) + 1
    );
    return seenAt >= since ? "met" : "not_met";
  }
  return member.observedCondition === "unknown" ? "unavailable" : member.observedCondition;
}

function groupOutcome(
  mode: "any" | "all",
  outcomes: MemberOutcome[]
): { outcome: MemberOutcome; reason?: string } {
  const available = outcomes.filter((o) => o !== "unavailable");
  if (available.length === 0) return { outcome: "unavailable", reason: "members_unavailable" };
  const met =
    mode === "all" ? available.every((o) => o === "met") : available.some((o) => o === "met");
  return { outcome: met ? "met" : "not_met" };
}

export async function evaluateAlertGroup(
  rows: GroupMember[],
  alert: Alert,
  now = new Date()
): Promise<BindingResult> {
  const condition = conditionSchema.parse(alert.condition);
  const state = condition.kind === "state" ? condition : undefined;
  const members = Object.fromEntries(
    rows.map((row) => [
      row.id,
      {
        outcome: memberOutcome(row as MemberRow, now, {
          cadenceSec: getCapability(alert.capabilityKey)?.minCadenceSec ?? 0,
          resolvedAt: alert.resolvedAt,
        }),
        name: alertDisplayName(row),
        capabilityKey: row.capabilityKey,
      },
    ])
  );
  const { outcome, reason } = groupOutcome(
    state?.compositeMode ?? "any",
    Object.values(members).map((m) => m.outcome)
  );
  return {
    result: {
      kind: "stateful",
      outcome,
      facts: { members, ...(reason ? { unavailableReason: reason } : {}) },
    },
  };
}
