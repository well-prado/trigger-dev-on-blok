// From apps/webapp/app/v3/services/alerts/engine/productionEvaluateBinding.server.ts of Trigger.dev 4.9.10 (Apache-2.0); without its logs, and with what it reads given to it.
import type { Alert } from "./alert.ts";
import {
  type AlertCapability,
  alertParamsSchema,
  type CompositeFacts,
  componentFactsKey,
  conditionSchema,
  getCapability,
  GROUP_CAPABILITY_KEY,
  occurrenceExpiresAt,
  type Occurrence,
  selectedComponents,
  validateConditionParams,
} from "./contracts/index.ts";
import type { BindingResult } from "./step.ts";
import { queryResultToBindingResult } from "./step.ts";
import {
  checkpointSince,
  clickhouseDateTimeLiteral,
  DEFAULT_CHECKPOINT_LOOKBACK_SEC,
  evaluateQueryCapability,
  forwardUntil,
  keysetAfter,
  type QueryRowRunner,
  type QueryEvaluatorConfig,
  type RowCursor,
} from "./evaluator.ts";
import { evaluateAlertGroup, type GroupMember } from "./group.ts";

/** How long a row is known, so that it is not told twice. */
export const SEEN_RETENTION_SEC = 604_800;

export interface BindingDeps {
  runner: QueryRowRunner;
  now: () => Date;
  members: GroupMember[];
}

interface ResolvedDeps {
  runner: QueryRowRunner;
  queryEvaluatorConfig?: QueryEvaluatorConfig;
  checkpointLookbackSec: number;
  seenRetentionSec: number;
  now: () => Date;
}

export function createEvaluateBinding(
  deps: BindingDeps
): (alert: Alert, capability: AlertCapability) => Promise<BindingResult> {
  const resolved: ResolvedDeps = {
    ...deps,
    checkpointLookbackSec: DEFAULT_CHECKPOINT_LOOKBACK_SEC,
    seenRetentionSec: SEEN_RETENTION_SEC,
  };
  return async (alert, capability) => {
    const invalid = invalidConditionParams(alert, capability);
    if (invalid) {
      return {
        result: {
          kind: "stateful",
          outcome: "unavailable",
          facts: { unavailableReason: `invalid_params: ${invalid}` },
        },
      };
    }
    if (capability.key === GROUP_CAPABILITY_KEY) {
      return evaluateAlertGroup(deps.members, alert, resolved.now());
    }
    if (capability.binding.compositeOf) {
      return evaluateCompositeBinding(alert, capability, resolved);
    }
    return evaluateQueryBinding(alert, capability, resolved);
  };
}

function invalidConditionParams(alert: Alert, capability: AlertCapability): string | undefined {
  const condition = conditionSchema.safeParse(alert.condition);
  if (!condition.success) return condition.error.issues[0]?.message ?? "invalid condition";
  if (condition.data.kind !== "state" || !condition.data.params) return undefined;
  try {
    validateConditionParams(condition.data.params, capability.binding.params ?? []);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}

function mergeEffectiveParams(
  condition: Record<string, unknown>,
  declared: Array<{ key: string; default: number }> | undefined
): Record<string, number> {
  const conditionParams =
    typeof condition.params === "object" && condition.params !== null
      ? (condition.params as Record<string, number>)
      : {};
  const result: Record<string, number> = {};
  if (declared) {
    for (const p of declared) {
      result[p.key] = conditionParams[p.key] ?? p.default;
    }
  }
  return result;
}

function filterParamsForCapability(
  allParams: Record<string, number>,
  declared: Array<{ key: string }> | undefined
): Record<string, number> {
  if (!declared) return {};
  const result: Record<string, number> = {};
  for (const p of declared) {
    if (p.key in allParams) {
      result[p.key] = allParams[p.key]!;
    }
  }
  return result;
}

const ROW_TIME_COLUMNS = ["group_first_seen", "minute"];

function rowTimeColumns(capability: AlertCapability): string[] {
  const column = capability.binding.rowTimeColumn;
  return column ? [column] : ROW_TIME_COLUMNS;
}

function rowTime(
  row: Record<string, unknown> | undefined,
  timeColumns: string[]
): Date | undefined {
  const value = timeColumns.map((col) => row?.[col]).find((v) => typeof v === "string");
  if (typeof value !== "string") return undefined;
  const parsed = new Date(`${value.replace(" ", "T")}Z`);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function rowCursor(
  row: Record<string, unknown> | undefined,
  rowKey: string[],
  timeColumns: string[]
): RowCursor | undefined {
  const timeColumn = timeColumns.find((col) => typeof row?.[col] === "string");
  if (!row || !timeColumn) return undefined;
  const columns = [timeColumn, ...rowKey.filter((col) => col !== timeColumn)];
  return columns.map((col) => [col, String(row[col])]);
}

function storedCursor(
  alert: Alert,
  field: "cursor" | "lateCursor",
  rowKey: string[],
  timeColumns: string[]
): RowCursor | undefined {
  const stored = (alert.evaluatorState as Record<string, unknown> | null)?.[field];
  const allowed = new Set([...timeColumns, ...rowKey]);
  const valid =
    Array.isArray(stored) &&
    stored.length > 0 &&
    stored.every(
      (pair: unknown) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        typeof pair[0] === "string" &&
        allowed.has(pair[0]) &&
        typeof pair[1] === "string"
    );
  return valid ? (stored as RowCursor) : undefined;
}

function storedCheckpoint(alert: Alert): string | undefined {
  const stored = (alert.evaluatorState as Record<string, unknown> | null)?.checkpoint;
  if (typeof stored !== "string" || Number.isNaN(new Date(stored).getTime())) return undefined;
  return stored;
}

function storedLateWindow(alert: Alert): { since: Date; until: Date; replay: boolean } | undefined {
  const stored = (alert.evaluatorState as Record<string, unknown> | null)?.lateWindow as
    | { since?: unknown; until?: unknown; replay?: unknown }
    | undefined;
  if (typeof stored?.since !== "string" || typeof stored.until !== "string") return undefined;
  const since = new Date(stored.since);
  const until = new Date(stored.until);
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime())) return undefined;
  return { since, until, replay: stored.replay === true };
}

function storedLateResumeFrom(alert: Alert): Date | undefined {
  const stored = (alert.evaluatorState as Record<string, unknown> | null)?.lateResumeFrom;
  if (typeof stored !== "string" || Number.isNaN(new Date(stored).getTime())) return undefined;
  return new Date(stored);
}

function storedActivatedFloor(alert: Alert): string | undefined {
  const stored = (alert.evaluatorState as Record<string, unknown> | null)?.activatedFloor;
  if (typeof stored !== "string" || Number.isNaN(new Date(stored).getTime())) return undefined;
  return stored;
}

async function evaluateQueryBinding(
  alert: Alert,
  capability: AlertCapability,
  deps: ResolvedDeps
): Promise<BindingResult> {
  const params = alertParamsSchema.parse(alert.params);
  const condition = conditionSchema.parse(alert.condition);
  const now = deps.now();
  const checkpoint = storedCheckpoint(alert);
  const activatedFloor = storedActivatedFloor(alert);
  const usesCheckpoint = capability.binding.ctx?.includes("checkpoint") ?? false;
  const observingSince = activatedFloor
    ? new Date(Math.max(alert.createdAt.getTime(), Date.parse(activatedFloor)))
    : alert.createdAt;
  const lateSince = checkpointSince(
    checkpoint ? new Date(checkpoint) : undefined,
    observingSince,
    deps.checkpointLookbackSec,
    { now, seenRetentionSec: deps.seenRetentionSec }
  );
  const forwardSince = checkpoint
    ? new Date(Math.max(lateSince.getTime(), Math.floor(Date.parse(checkpoint) / 60_000) * 60_000))
    : lateSince;
  const forwardEnd = forwardUntil(now);
  const rowKey = capability.binding.rowKey ?? [];
  const timeColumns = rowTimeColumns(capability);
  const savedWindow = storedCursor(alert, "lateCursor", rowKey, timeColumns)
    ? storedLateWindow(alert)
    : undefined;
  const lateMinSince = now.getTime() - (deps.seenRetentionSec - deps.checkpointLookbackSec) * 1000;
  const resumeFrom = storedLateResumeFrom(alert);
  const lateRange = savedWindow
    ? {
        since: new Date(Math.max(savedWindow.since.getTime(), lateMinSince)),
        until: savedWindow.until,
      }
    : {
        since: resumeFrom
          ? new Date(Math.min(lateSince.getTime(), Math.max(resumeFrom.getTime(), lateMinSince)))
          : lateSince,
        until: forwardSince,
      };
  const matchWindow = {
    from: new Date(Math.min(lateRange.since.getTime(), forwardSince.getTime())),
    to: forwardEnd,
  };

  const evaluateRange = (since: Date, until: Date, after: RowCursor | undefined) =>
    evaluateQueryCapability(
      {
        capabilityKey: alert.capabilityKey,
        params,
        condition,
        organizationId: alert.organizationId,
        projectId: alert.projectId,
        now,
        capability,
        matchWindow,
        observingSince,
        ctx: usesCheckpoint
          ? {
              checkpoint: clickhouseDateTimeLiteral(since),
              until: clickhouseDateTimeLiteral(until),
              after: after ? keysetAfter(after) : "1 = 1",
            }
          : undefined,
      },
      deps.runner,
      deps.queryEvaluatorConfig
    );

  const forward = await evaluateRange(
    forwardSince,
    forwardEnd,
    storedCursor(alert, "cursor", rowKey, timeColumns)
  );
  const forwardRows = forward.kind === "occurrence" ? forward.occurrences : [];
  let result = forward;
  let lateCursor: RowCursor | undefined;
  let lateDrained = false;
  if (
    usesCheckpoint &&
    forward.kind === "occurrence" &&
    lateRange.since.getTime() < lateRange.until.getTime()
  ) {
    const late = await evaluateRange(
      lateRange.since,
      lateRange.until,
      storedCursor(alert, "lateCursor", rowKey, timeColumns)
    );
    if (late.kind === "occurrence" && late.facts.capped) {
      lateCursor = rowCursor(late.occurrences.at(-1)?.facts, rowKey, timeColumns);
    }
    lateDrained = late.kind === "occurrence" && !late.facts.capped;
    if (late.kind === "occurrence" && late.occurrences.length > 0) {
      result = {
        ...forward,
        outcome: "met",
        occurrences: [...late.occurrences, ...forwardRows],
      };
    }
  }

  // Accepted: a row arriving behind the cursor during a replay-window drain is not replayed again.
  const lateState = lateCursor
    ? {
        lateCursor,
        lateWindow: {
          since: lateRange.since.toISOString(),
          until: lateRange.until.toISOString(),
          replay: savedWindow ? savedWindow.replay : resumeFrom !== undefined,
        },
      }
    : savedWindow && lateDrained
      ? {
          lateResumeFrom: (savedWindow.replay
            ? savedWindow.until
            : savedWindow.since
          ).toISOString(),
        }
      : {};

  if (result.kind === "occurrence") {
    const occurrences: Occurrence[] = [];
    for (const raw of result.occurrences) {
      if (!raw.sourceEventId) {
        continue;
      }
      const time = rowTime(raw.facts, timeColumns);
      if (!time) {
        continue;
      }
      occurrences.push({
        ...raw,
        sourceEventId: raw.sourceEventId,
        rowTime: time,
        expiresAt: occurrenceExpiresAt(time, deps.seenRetentionSec),
      });
    }
    const emitted = { ...result, occurrences };
    if (result.facts.capped) {
      const lastForward = forwardRows.at(-1)?.facts;
      const newest = rowTime(lastForward, timeColumns);
      const cursor = rowCursor(lastForward, rowKey, timeColumns);
      if (newest && cursor) {
        return {
          result: emitted,
          evaluatorStatePatch: {
            checkpoint: newest.toISOString(),
            cursor,
            ...lateState,
            activatedFloor,
          },
        };
      }
      return {
        result: emitted,
        evaluatorStatePatch: checkpoint ? { checkpoint, ...lateState, activatedFloor } : undefined,
      };
    }
    return {
      result: emitted,
      evaluatorStatePatch: { checkpoint: now.toISOString(), ...lateState, activatedFloor },
    };
  }

  return {
    ...queryResultToBindingResult({ status: result.outcome, facts: result.facts }),
    evaluatorStatePatch: activatedFloor ? { activatedFloor } : undefined,
  };
}

const COMPONENT_FACTS = ["signals", "offendingGroups", "unavailableReason"];

function compositeOutcome(
  mode: "any" | "all",
  components: CompositeFacts["components"],
  failed: boolean
): { outcome: "met" | "not_met" | "unavailable"; reason?: string } {
  const available = Object.values(components).filter((c) => c.outcome !== "unavailable");
  const decided =
    mode === "all"
      ? available.some((c) => c.outcome !== "met")
      : available.some((c) => c.outcome === "met");
  if (decided) return { outcome: mode === "all" ? "not_met" : "met" };
  if (failed) return { outcome: "unavailable", reason: "sub_query_failed" };
  if (available.length === 0) return { outcome: "unavailable", reason: "sub_unavailable" };
  return { outcome: mode === "all" ? "met" : "not_met" };
}

async function evaluateCompositeBinding(
  alert: Alert,
  capability: AlertCapability,
  deps: ResolvedDeps
): Promise<BindingResult> {
  const parsed = conditionSchema.parse(alert.condition);
  const state = parsed.kind === "state" ? parsed : undefined;
  const condition = alert.condition as Record<string, unknown>;
  const allEffective = mergeEffectiveParams(condition, capability.binding.params);

  const components: CompositeFacts["components"] = {};
  const unavailableComponents: string[] = [];
  const failedComponents: string[] = [];

  for (const subKey of selectedComponents(capability, parsed)) {
    const subCap = getCapability(subKey);
    if (!subCap) continue;

    const subParams = filterParamsForCapability(allEffective, subCap.binding.params);
    const subAlert = {
      ...alert,
      capabilityKey: subKey,
      condition: { ...condition, params: subParams },
    } as Alert;
    const key = componentFactsKey(subKey);

    let subResult: BindingResult;
    try {
      subResult = await evaluateQueryBinding(subAlert, subCap, deps);
    } catch {
      components[key] = {
        outcome: "unavailable",
        effectiveParams: subParams,
        unavailableReason: "query_failed",
      };
      failedComponents.push(key);
      continue;
    }

    const outcome = subResult.result.kind === "stateful" ? subResult.result.outcome : "unavailable";
    const facts = subResult.result.facts as Record<string, unknown>;
    components[key] = {
      outcome,
      effectiveParams: subParams,
      ...Object.fromEntries(COMPONENT_FACTS.filter((k) => k in facts).map((k) => [k, facts[k]])),
    };
    if (outcome === "unavailable") unavailableComponents.push(key);
  }

  const { outcome, reason } = compositeOutcome(
    state?.compositeMode ?? "any",
    components,
    failedComponents.length > 0
  );
  const facts: CompositeFacts = {
    components,
    unavailableComponents,
    failedComponents,
    ...(reason ? { unavailableReason: reason } : {}),
  };
  return { result: { kind: "stateful", outcome, facts } };
}
