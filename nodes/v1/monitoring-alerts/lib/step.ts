// From apps/webapp/app/v3/services/alerts/engine/evaluateAlert.server.ts of Trigger.dev 4.9.10 (Apache-2.0); what it reads is given to it, and what is to be written is given back instead of written.
import type { Alert, Outcome } from "./alert.ts";
import {
  type AlertCapability,
  type AlertEventType,
  type EvaluationResult,
  transition,
  type AlertState,
  type Behavior,
  GROUP_CAPABILITY_KEY,
} from "./contracts/index.ts";
import {
  DEFAULT_DISTRIBUTION_WINDOW_SEC,
  capCadenceSec,
  nextEvaluationAt as computeNextEvaluationAt,
} from "./schedule.ts";
import { resolveAlertCapability } from "./query-alerts/resolve.ts";

const UNAVAILABLE_REASON_CHARS = 300;

export type CompositeHysteresisState = {
  consecutiveMet: number;
  consecutiveNotMet: number;
};

const FRESH_HYSTERESIS: CompositeHysteresisState = {
  consecutiveMet: 0,
  consecutiveNotMet: 0,
};

export function applyCompositeHysteresis(
  prev: CompositeHysteresisState,
  rawOutcome: "met" | "not_met" | "unavailable"
): { state: CompositeHysteresisState; effective: "met" | "not_met" | "unchanged" } {
  if (rawOutcome === "unavailable") {
    return { state: { consecutiveMet: 0, consecutiveNotMet: 0 }, effective: "unchanged" };
  }
  if (rawOutcome === "met") {
    const consecutiveMet = prev.consecutiveMet + 1;
    return {
      state: { consecutiveMet, consecutiveNotMet: 0 },
      effective: consecutiveMet >= 2 ? "met" : "unchanged",
    };
  }
  const consecutiveNotMet = prev.consecutiveNotMet + 1;
  return {
    state: { consecutiveMet: 0, consecutiveNotMet },
    effective: consecutiveNotMet >= 2 ? "not_met" : "unchanged",
  };
}

export type BindingResult = {
  result: EvaluationResult;
  evaluatorStatePatch?: Record<string, unknown>;
};

export function queryResultToBindingResult(qr: {
  status: string;
  facts: Record<string, unknown>;
}): BindingResult {
  return {
    result: {
      kind: "stateful",
      outcome: qr.status,
      facts: qr.facts,
    } as EvaluationResult,
  };
}

export type EvaluateBindingFn = (
  alert: Alert,
  capability: AlertCapability
) => Promise<BindingResult>;

export interface EvaluateAlertDeps {
  evaluateBinding: EvaluateBindingFn;
  /** Which of these rows were told of already. */
  seen: (keys: string[]) => Promise<Set<string>>;
  now: () => Date;
  cadenceCapSec?: number;
}

export async function evaluateAlert(
  alert: Alert,
  deps: EvaluateAlertDeps
): Promise<Outcome> {
  const resolved = resolveAlertCapability(alert);
  if (!resolved) {
    return { nextEvaluationAt: scheduleNext(alert, 300, deps) };
  }
  const { capability } = resolved;
  const usesHysteresis =
    !!capability.binding.compositeOf || capability.key === GROUP_CAPABILITY_KEY;

  let result: EvaluationResult;
  let evaluatorStatePatch: Record<string, unknown> | undefined;
  try {
    ({ result, evaluatorStatePatch } = resolved.unavailable
      ? {
          result: {
            kind: "stateful",
            outcome: "unavailable",
            facts: {
              unavailableReason: resolved.unavailable.reason,
              unavailableCode: resolved.unavailable.code,
            },
          },
          evaluatorStatePatch: alert.evaluatorState ?? undefined,
        }
      : await deps.evaluateBinding(alert, capability));
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const message = raw.length > 512 ? raw.slice(0, 512) : raw;
    const now = deps.now();
    return {
      pendingMetSince: null,
      nextEvaluationAt: scheduleNext(alert, capability.minCadenceSec, deps),
      evaluatorState: {
        ...(alert.evaluatorState as Record<string, unknown> | null),
        ...(usesHysteresis
          ? { compositeHysteresis: { consecutiveMet: 0, consecutiveNotMet: 0 } }
          : {}),
        lastError: { reason: `template_error: ${message}`.slice(0, 120), at: now.toISOString() },
      },
    };
  }

  let unavailableReason: string | null = null;
  let unavailableCode: string | undefined;
  if (result.kind === "stateful" && result.outcome === "unavailable") {
    const facts = result.facts as Record<string, unknown>;
    const raw = typeof facts.unavailableReason === "string" ? facts.unavailableReason : "unknown";
    unavailableReason = raw.slice(0, UNAVAILABLE_REASON_CHARS);
    unavailableCode = typeof facts.unavailableCode === "string" ? facts.unavailableCode : undefined;
  }

  if (usesHysteresis && result.kind === "stateful") {
    const prevHyst =
      (alert.evaluatorState as Record<string, unknown> | null)?.compositeHysteresis != null
        ? ((alert.evaluatorState as Record<string, unknown>)
            .compositeHysteresis as CompositeHysteresisState)
        : FRESH_HYSTERESIS;

    const components = (result.facts as Record<string, unknown>).components as
      | Record<string, { outcome: string; effectiveParams: Record<string, number> }>
      | undefined;
    const lastEffectiveParams: Record<string, number> = {};
    if (components) {
      for (const comp of Object.values(components)) {
        if (comp.effectiveParams) {
          Object.assign(lastEffectiveParams, comp.effectiveParams);
        }
      }
    }

    evaluatorStatePatch = {
      ...evaluatorStatePatch,
      lastComponents: components ?? {},
      lastEffectiveParams,
      observedAt: deps.now().toISOString(),
    };

    if (
      result.outcome === "met" ||
      result.outcome === "not_met" ||
      result.outcome === "unavailable"
    ) {
      const { state, effective } = applyCompositeHysteresis(prevHyst, result.outcome);
      evaluatorStatePatch = { ...evaluatorStatePatch, compositeHysteresis: state };

      if (effective === "unchanged") {
        result = { kind: "stateful", outcome: "unavailable", facts: result.facts };
      } else {
        result = { kind: "stateful", outcome: effective, facts: result.facts };
      }
    }
  }

  const condition = alert.condition as Record<string, unknown>;
  const holdSec = typeof condition.holdSec === "number" ? condition.holdSec : 0;

  const prevState: AlertState = {
    lifecycle: alert.lifecycle as AlertState["lifecycle"],
    attention: alert.attention as AlertState["attention"],
    observedCondition: alert.observedCondition as AlertState["observedCondition"],
    pendingMetSince: alert.pendingMetSince,
  };

  const behavior: Behavior = {
    expiresAt: alert.expiresAt?.toISOString(),
  };

  const now = deps.now();
  if (result.kind === "occurrence") {
    const byKey = new Map<string, (typeof result.occurrences)[number]>();
    for (const o of result.occurrences) {
      if (o.sourceEventId && !byKey.has(o.sourceEventId)) byKey.set(o.sourceEventId, o);
    }
    const seen = await deps.seen(Array.from(byKey.keys()));
    result = {
      ...result,
      occurrences: Array.from(byKey.values()).filter((o) => !seen.has(o.sourceEventId)),
    };
  }
  const transitioned = transition(prevState, { result, now, holdSec, behavior });
  const { next, events, notify = false, latestOccurrenceAt } = transitioned;
  const conditionChanged = next.observedCondition !== prevState.observedCondition;
  const occurrenceSeenAt =
    result.kind === "occurrence" && result.occurrences.length > 0
      ? now.toISOString()
      : (alert.evaluatorState as { occurrenceSeenAt?: string } | null)?.occurrenceSeenAt;
  return {
    attention: next.attention,
    observedCondition: next.observedCondition,
    pendingMetSince: next.pendingMetSince,
    lifecycle: next.lifecycle,
    nextEvaluationAt: scheduleNext(alert, capability.minCadenceSec, deps),
    ...(conditionChanged ? { observedConditionChangedAt: now } : {}),
    evaluatorState: {
      ...(evaluatorStatePatch ?? {}),
      ...(occurrenceSeenAt ? { occurrenceSeenAt } : {}),
      lastError: unavailableReason
        ? { reason: unavailableReason, code: unavailableCode, at: now.toISOString() }
        : null,
    },
    events: buildOutcomeEvents(events, result, now, capability),
    notify,
    ...(result.kind === "occurrence"
      ? {
          occurrences: result.occurrences.map(({ sourceEventId, rowTime, expiresAt }) => ({
            sourceEventId,
            rowTime,
            expiresAt,
          })),
          latestAt: latestOccurrenceAt ?? null,
        }
      : {}),
  };
}

function scheduleNext(alert: Alert, cadenceSec: number, deps: EvaluateAlertDeps): Date {
  const now = deps.now();
  return computeNextEvaluationAt({
    previousDueAt: alert.nextEvaluationAt ?? now,
    cadenceSec: capCadenceSec(cadenceSec, deps.cadenceCapSec),
    now,
    alertId: alert.id,
    windowSec: DEFAULT_DISTRIBUTION_WINDOW_SEC,
  });
}

const BATCH_ROWS = 10;
const BATCH_EXTRA_COLUMNS = 3;
const BATCH_VALUE_CHARS = 200;

function batchValue(value: unknown): unknown {
  if (typeof value === "string") return value.slice(0, BATCH_VALUE_CHARS);
  if (value !== null && typeof value === "object") {
    return JSON.stringify(value).slice(0, BATCH_VALUE_CHARS);
  }
  return value;
}

function occurrenceBatch(
  occurrences: Extract<EvaluationResult, { kind: "occurrence" }>["occurrences"],
  capability: AlertCapability
) {
  const rowKey = capability.binding.rowKey ?? [];
  const skip = new Set([...rowKey, capability.binding.rowTimeColumn]);
  const rows = [...occurrences]
    .sort((a, b) => a.rowTime.getTime() - b.rowTime.getTime())
    .slice(0, BATCH_ROWS)
    .map((o) => ({
      id: rowKey.length ? rowKey.map((col) => String(o.facts[col])).join(":") : o.sourceEventId,
      time: o.rowTime.toISOString(),
      columns: Object.fromEntries(
        Object.entries(o.facts)
          .filter(([col]) => !skip.has(col))
          .slice(0, BATCH_EXTRA_COLUMNS)
          .map(([col, value]) => [col, batchValue(value)])
      ),
    }));
  return {
    rows,
    total: occurrences.length,
    overflow: Math.max(0, occurrences.length - BATCH_ROWS),
  };
}

function buildOutcomeEvents(
  events: AlertEventType[],
  result: EvaluationResult,
  now: Date,
  capability: AlertCapability
): Array<{
  type: AlertEventType;
  at: Date;
  facts: Record<string, unknown>;
  sourceEventId?: string;
}> {
  if (result.kind === "stateful") {
    return events.map((type) => ({ type, at: now, facts: result.facts }));
  }

  const occ = result.occurrences.reduce<(typeof result.occurrences)[number] | undefined>(
    (latest, o) => (!latest || o.rowTime > latest.rowTime ? o : latest),
    undefined
  );
  const facts = occ ? (occ.facts as Record<string, unknown>) : result.facts;
  const batch =
    capability.binding.source === "custom"
      ? { batch: occurrenceBatch(result.occurrences, capability) }
      : {};
  return events.map((type) => {
    return {
      type,
      at: now,
      facts: { ...facts, ...batch },
      sourceEventId: occ?.sourceEventId,
    };
  });
}
