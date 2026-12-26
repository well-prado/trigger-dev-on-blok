// From apps/webapp/app/presenters/v3/AlertDetailPresenter.server.ts of Trigger.dev 4.9.10 (Apache-2.0); what the database holds is given to it.
import { formatDistanceToNow } from "date-fns";
import {
  alertParamsSchema,
  compileTemplate,
  compositeComponentSchema,
  conditionSchema,
  displayStatus,
  getCapability,
  notifierRefKey,
  type AlertParams,
  type CompositeFacts,
  type Condition,
  type DisplayStatus,
  type EvaluationResult,
  type NotifierRef,
} from "../../monitoring-alerts/lib/contracts/index.ts";
import { clickhouseDateTimeLiteral, resolveEffectiveParams, scopeWhere } from "../../monitoring-alerts/lib/evaluator.ts";
import { channelIssues, channelsById, type ChannelIssue, type NotifierChannel } from "./channels.ts";
import { episodeFromTimes, episodeStateOutcome, type AlertEpisode } from "./episode.ts";
import type { Alert, AlertEvent, EventTimes } from "./kept.ts";
import { AREA_LABEL } from "./rows.ts";
import { conditionSummary, humanizeSeconds, limitScopeLabel } from "./summaries.ts";

export type CurrentReading =
  | { status: "available"; result: EvaluationResult; observedAt: Date }
  | { status: "unavailable"; observedAt: Date; lastError?: string };
type FactsComponents = CompositeFacts["components"];

function formatExpiresAt(expiresAt: Date, now: Date): string {
  return expiresAt <= now ? `expired ${formatDistanceToNow(expiresAt)} ago` : `in ${formatDistanceToNow(expiresAt)}`;
}

function parseComponents(components: unknown): FactsComponents | null {
  if (typeof components !== "object" || !components) return null;
  const read = Object.entries(components).flatMap(([key, entry]) => {
    const parsed = compositeComponentSchema.safeParse(entry);
    return parsed.success ? [[key, parsed.data] as const] : [];
  });
  return read.length > 0 ? Object.fromEntries(read) : null;
}

type AlertDetailNotifier = {
  key: string;
  label: string;
};

export type AlertDetailEvent = {
  id: string;
  type: AlertEvent["type"];
  at: Date;
  actorId: string | null;
  factsSummary: string;
  fingerprint?: string;
  taskIdentifier?: string;
};

export type AlertDetailObjectLink =
  | { kind: "queue"; friendlyId: string; name: string }
  | { kind: "task"; taskIdentifier: string; name: string }
  | { kind: "fingerprint"; fingerprint: string; name: string };

export type AlertDetail = {
  id: string;
  name: string;
  capabilityKey: string;
  lifecycle: string;
  capabilityTitle: string;
  capabilityDescription?: string;
  area: string;
  environmentId: string;
  kind: Condition["kind"];
  compositeMode?: "any" | "all";
  operator?: ">" | "<";
  thresholdValue?: number;
  scope: AlertParams["scope"];
  scopeSummary: string;
  conditionSummary: string;
  compiledQuery?: string;
  windowSec?: number;
  behaviorSummary: string;
  behaviorLabel: string;
  status: DisplayStatus;
  channelIssues: ChannelIssue[];
  evaluated: boolean;
  resolvedByLabel: string | null;
  stoppedByLabel: string | null;
  notifiers: AlertDetailNotifier[];
  events: AlertDetailEvent[];
  latestRaisedEventFacts?: Record<string, unknown>;
  occurrenceSummary?: { lastOccurrenceAt: Date; countSinceRaise: number };
  occurrenceCount: number;
  countSinceRaise?: number;
  firstEventAt?: Date;
  lastEventAt?: Date;
  expiresAt: Date | null;
  unitSuffix: string;
  unit?: string;
  reading:
    | { kind?: "value"; value: number; threshold?: number }
    | { kind: "lowVolume"; total: number; windowSec?: number }
    | {
        kind: "noData";
        reason?: string;
        windowSec?: number;
        lastRaised?: { value: number; at: Date };
      }
    | { kind: "state"; state: "met" | "not_met" | "unknown"; observedAt: Date }
    | null;
  stateOutcome: "met" | "not_met" | "unavailable" | null;
  episode: AlertEpisode;
  currentReading: CurrentReading;
  objectLink?: AlertDetailObjectLink;
  factsComponents: FactsComponents | null;
  effectiveParams: { key: string; label: string; value: number; unit?: string }[];
};

const UNIT_SUFFIX: Record<string, string> = {
  duration_ms: "ms",
  percent: "%",
  rate_per_hour: "/hr",
};

const MAX_SUMMARY_LENGTH = 120;
const IGNORED_FACT_KEYS = new Set(["observedAt", "bucketSec"]);

function checkpointOf(alert: Alert): Date {
  const stored = alert.evaluatorState?.checkpoint;
  if (typeof stored !== "string" || Number.isNaN(new Date(stored).getTime())) {
    return alert.createdAt;
  }
  return new Date(stored);
}

function unitSuffix(unit: unknown): string {
  return typeof unit === "string" ? (UNIT_SUFFIX[unit] ?? "") : "";
}

function componentsSummary(components: unknown): string {
  if (typeof components !== "object" || components === null) return "";
  return Object.entries(components as Record<string, unknown>)
    .map(([name, component]) => {
      const outcome = (component as { outcome?: unknown } | null)?.outcome;
      return outcome === "met"
        ? `${name} met`
        : outcome === "not_met"
          ? `${name} not met`
          : outcome === "unavailable"
            ? `${name} unavailable`
            : "";
    })
    .filter(Boolean)
    .join(", ");
}

function factsSummary(
  facts: Record<string, unknown> | null | undefined,
  capabilityUnit?: string,
  kind?: Condition["kind"],
  windowSec?: number,
  configuredThreshold?: number
): string {
  if (!facts) return "";
  let summary = "";
  if (facts.components !== undefined) {
    summary = componentsSummary(facts.components);
  } else if (kind === "state") {
    summary = "";
  } else if (kind === "absence") {
    const window = typeof facts.windowSec === "number" ? facts.windowSec : windowSec;
    summary = window ? `No events in ${humanizeSeconds(window)}` : "No events in window";
  } else if (typeof facts.value === "number") {
    const suffix = unitSuffix(facts.unit ?? capabilityUnit);
    summary = `${facts.value}${suffix}`;
    const threshold = typeof facts.threshold === "number" ? facts.threshold : configuredThreshold;
    if (threshold !== undefined) summary += ` vs ${threshold}${suffix}`;
  } else if (typeof facts.taskIdentifier === "string") {
    summary = facts.taskIdentifier;
  } else if (kind !== "occurrence") {
    summary = facts.total === 0 || facts.lowVolume === true ? "No data" : "";
  } else {
    summary = Object.entries(facts)
      .filter(
        ([key, value]) =>
          !IGNORED_FACT_KEYS.has(key) &&
          value !== "" &&
          (typeof value === "string" || typeof value === "number")
      )
      .map(([key, value]) => `${key}: ${value}`)
      .join(", ");
  }
  return summary.slice(0, MAX_SUMMARY_LENGTH);
}

export function readingFor(
  currentReading: CurrentReading,
  kind?: Condition["kind"],
  windowSec?: number,
  latestRaised?: { facts?: Record<string, unknown> | null; at: Date }
): AlertDetail["reading"] {
  if (currentReading.status !== "available" || currentReading.result.kind !== "stateful") {
    return null;
  }
  if (kind === "state") {
    const outcome = currentReading.result.outcome;
    return {
      kind: "state",
      state: outcome === "met" || outcome === "not_met" ? outcome : "unknown",
      observedAt: currentReading.observedAt,
    };
  }
  const facts = currentReading.result.facts;
  if ((currentReading.result.outcome as string) === "unavailable") {
    const raisedValue = latestRaised?.facts?.value;
    return {
      kind: "noData",
      reason: typeof facts?.unavailableReason === "string" ? facts.unavailableReason : undefined,
      windowSec,
      lastRaised:
        typeof raisedValue === "number" && latestRaised
          ? { value: raisedValue, at: latestRaised.at }
          : undefined,
    };
  }
  if (facts?.lowVolume === true || facts?.total === 0) {
    return {
      kind: "lowVolume",
      total: typeof facts.total === "number" ? facts.total : 0,
      windowSec: typeof facts.windowSec === "number" ? facts.windowSec : windowSec,
    };
  }
  if (typeof facts?.value !== "number") return null;
  return {
    value: facts.value,
    threshold: typeof facts.threshold === "number" ? facts.threshold : undefined,
  };
}

function stateOutcomeFor(
  currentReading: CurrentReading,
  episode: AlertEpisode
): AlertDetail["stateOutcome"] {
  if (currentReading.status === "unavailable") return null;
  const outcome = currentReading.result.outcome;
  return episodeStateOutcome(episode) ?? (outcome === "impossible" ? "unavailable" : outcome);
}

function areaLabel(area: string): string {
  return AREA_LABEL[area as keyof typeof AREA_LABEL] ?? area;
}

function scopeDetail(scope: AlertParams["scope"], area: string): string {
  switch (scope.type) {
    case "queue":
      return `Queue ${scope.queue}`;
    case "queuePattern":
      return `Matching ${scope.pattern}`;
    case "task":
      return `Task ${scope.taskIdentifier}`;
    case "all": {
      const label = areaLabel(area);
      if (area === "queues") return "All queues";
      if (area === "runs") return "All tasks";
      return `All ${label.toLowerCase()}`;
    }
    case "errorGroup":
      return `Error ${scope.fingerprint.slice(0, 8)} in ${scope.taskIdentifier}`;
  }
}

function scopeSummary(
  scope: AlertParams["scope"],
  area: string,
  capabilityKey: string,
  components?: string[]
): string {
  const limits = limitScopeLabel(capabilityKey, components);
  return `${areaLabel(area)} · ${limits ?? scopeDetail(scope, area)}`;
}

function latestDate(a: Date | undefined, b: Date | null): Date | undefined {
  if (!a) return b ?? undefined;
  return b && b > a ? b : a;
}

function factString(
  facts: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  const value = facts?.[key];
  return typeof value === "string" ? value : undefined;
}

function eventFingerprint(facts: Record<string, unknown> | null | undefined) {
  return factString(facts, "error_fingerprint") ?? factString(facts, "fingerprint");
}

function eventTaskIdentifier(facts: Record<string, unknown> | null | undefined) {
  return factString(facts, "task_identifier") ?? factString(facts, "taskIdentifier");
}

/** Error evidence: the latest raised event's facts; later occurrences are only counted. */
function errorEvidenceFor(
  events: AlertEvent[]
): Array<{ fingerprint?: string; taskIdentifier?: string; at: Date }> {
  const raised = events.find((event) => event.type === "raised");
  if (!raised) return [];
  return [
    {
      fingerprint: eventFingerprint(raised.facts),
      taskIdentifier: eventTaskIdentifier(raised.facts),
      at: raised.at,
    },
  ];
}

/** Current block for occurrence-kind alerts (§2.7): last occurrence time + count since the raise. */
function occurrenceSummaryFor(alert: {
  lastOccurrenceAt: Date | null;
  occurrencesSinceRaise: number;
}): { lastOccurrenceAt: Date; countSinceRaise: number } | undefined {
  return alert.lastOccurrenceAt
    ? { lastOccurrenceAt: alert.lastOccurrenceAt, countSinceRaise: alert.occurrencesSinceRaise }
    : undefined;
}

function windowSecFor(condition: Condition, alertParams: AlertParams): number | undefined {
  if (condition.kind === "threshold") return condition.windowSec;
  if (condition.kind === "absence") return condition.quietWindowSec;
  return alertParams.windowSec;
}

function detailEvent(
  event: AlertEvent,
  condition: Condition,
  alertParams: AlertParams,
  unit: string | undefined
): AlertDetailEvent {
  const errorScope =
    event.type === "raised" && alertParams.scope.type === "errorGroup"
      ? alertParams.scope
      : undefined;
  return {
    id: event.id,
    type: event.type,
    at: event.at,
    actorId: event.actorId,
    factsSummary: factsSummary(
      event.facts,
      unit,
      condition.kind,
      windowSecFor(condition, alertParams),
      condition.kind === "threshold" ? condition.value : undefined
    ),
    fingerprint: eventFingerprint(event.facts) ?? errorScope?.fingerprint,
    taskIdentifier: eventTaskIdentifier(event.facts) ?? errorScope?.taskIdentifier,
  };
}

export function alertDetailName(alert: Pick<Alert, "name" | "capabilityKey">): string {
  return alert.name ?? getCapability(alert.capabilityKey)?.title ?? alert.capabilityKey;
}

export type ChartAlert = Pick<
  AlertDetail,
  | "id"
  | "name"
  | "kind"
  | "capabilityKey"
  | "capabilityTitle"
  | "capabilityDescription"
  | "conditionSummary"
  | "operator"
  | "thresholdValue"
  | "unitSuffix"
  | "windowSec"
  | "scope"
  | "status"
  | "evaluated"
  | "episode"
  | "events"
> & { currentReading?: CurrentReading };

export function chartAlert(
  alert: Alert,
  windowEvents: AlertEvent[],
  eventTimes: EventTimes | undefined
): ChartAlert {
  const capability = getCapability(alert.capabilityKey);
  const condition = conditionSchema.parse(alert.condition);
  const alertParams = alertParamsSchema.parse(alert.params);
  return {
    id: alert.id,
    name: alertDetailName(alert),
    kind: condition.kind,
    capabilityKey: alert.capabilityKey,
    capabilityTitle: capability?.title ?? alert.capabilityKey,
    capabilityDescription: capability?.description,
    conditionSummary: conditionSummary(condition, capability?.unit, capability?.title),
    operator: condition.kind === "threshold" ? condition.operator : undefined,
    thresholdValue: condition.kind === "threshold" ? condition.value : undefined,
    unitSuffix: unitSuffix(capability?.unit),
    windowSec: windowSecFor(condition, alertParams),
    scope: alertParams.scope,
    status: displayStatus(alert.lifecycle, alert.attention),
    evaluated: alert.lastEvaluatedAt != null,
    episode: episodeFromTimes(
      { raisedAt: eventTimes?.raised ?? null, recoveredAt: eventTimes?.recovered ?? null },
      { attention: alert.attention, observedCondition: alert.observedCondition }
    ),
    events: windowEvents.map((event) =>
      detailEvent(event, condition, alertParams, capability?.unit)
    ),
  };
}

function extractFactsComponents(
  currentReading: CurrentReading,
  events: AlertEvent[],
  evaluatorState: Record<string, unknown> | null | undefined
): FactsComponents | null {
  if (
    currentReading.status === "available" &&
    currentReading.result.kind === "stateful" &&
    currentReading.result.facts
  ) {
    const live = parseComponents((currentReading.result.facts as Record<string, unknown>).components);
    if (live) return live;
  }
  for (const event of events) {
    if (event.type !== "raised" && event.type !== "recovered") continue;
    const facts = event.facts as Record<string, unknown> | null;
    if (!facts) continue;
    const parsed = parseComponents(facts.components);
    if (parsed) return parsed;
  }
  return parseComponents(evaluatorState?.lastComponents);
}

function notifiersFor(
  notifiers: NotifierRef[],
  channels: Map<string, NotifierChannel>
): AlertDetailNotifier[] {
  return notifiers.flatMap((notifier) => {
    if (notifier.type === "chat") return [];
    const name = channels.get(notifier.channelId)?.name;
    return [{ key: notifierRefKey(notifier), label: name ?? "Deleted channel" }];
  });
}

function behavior(expiresAt: Date | null, now: Date): { behaviorSummary: string; behaviorLabel: string } {
  if (!expiresAt) return { behaviorSummary: "Recurring", behaviorLabel: "Recurring" };
  const ends = formatExpiresAt(expiresAt, now);
  const said = expiresAt <= now ? ends : `expires ${ends}`;
  return { behaviorSummary: `Recurring, ${said}`, behaviorLabel: `Recurring · ${said}` };
}

/** What the database holds about an alert besides itself. */
export type AlertFacts = {
  /** The latest ones, newest first. */
  events: AlertEvent[];
  /** Those of the time shown, newest first. */
  windowEvents: AlertEvent[];
  times: EventTimes;
  firstEventAt: Date | null;
  raisedCount: number;
  channels: NotifierChannel[];
  environmentType: string;
  resolvedByLabel: string | null;
  stoppedByLabel: string | null;
  /** The id of the queue its scope names. */
  queueId: string | null;
};

/** With nothing to read now, the latest raise says what was seen. */
function shownReading(reading: CurrentReading, raised: AlertEvent | undefined): CurrentReading {
  if (reading.status !== "unavailable" || !raised) return reading;
  const { facts, at } = raised;
  if (typeof facts.value !== "number" && !Array.isArray(facts.offenders)) return reading;
  return { status: "available", result: { kind: "stateful", outcome: "met", facts }, observedAt: at };
}

function compiledQuery(alert: Alert, condition: Condition, alertParams: AlertParams): string | undefined {
  if (alert.query) return alert.query;
  const binding = getCapability(alert.capabilityKey)?.binding;
  if (binding?.type !== "query" || !binding.template) return undefined;
  const settings = resolveEffectiveParams(condition.kind === "state" ? condition : undefined, binding.params);
  const at = binding.ctx?.includes("checkpoint") ? { checkpoint: clickhouseDateTimeLiteral(checkpointOf(alert)), after: "1 = 1" } : undefined;
  return compileTemplate(binding.template, scopeWhere(alertParams), settings, at);
}

function effectiveParams(alert: Alert, condition: Condition): AlertDetail["effectiveParams"] {
  const chosen = condition.kind === "state" && condition.params ? condition.params : {};
  return (getCapability(alert.capabilityKey)?.binding.params ?? []).map(({ key, label, default: usual, unit }) => ({ key, label, value: chosen[key] ?? usual, unit }));
}

export function alertDetail(alert: Alert, facts: AlertFacts, reading: CurrentReading, now: Date): AlertDetail {
  const { events, times, channels, environmentType } = facts;
  const capability = getCapability(alert.capabilityKey);
  const condition = conditionSchema.parse(alert.condition);
  const alertParams = alertParamsSchema.parse(alert.params);
  const byId = channelsById(channels);
  const raised = events.find((event) => event.type === "raised");
  const episode = episodeFromTimes({ raisedAt: times.raised, recoveredAt: times.recovered }, { attention: alert.attention, observedCondition: alert.observedCondition });
  const currentReading = shownReading(reading, raised);
  const errorEvidence = condition.kind === "occurrence" ? errorEvidenceFor(events) : [];
  const occurrenceSummary = condition.kind === "occurrence" ? occurrenceSummaryFor(alert) : undefined;
  const windowSec = windowSecFor(condition, alertParams);
  const area = capability?.area ?? "unknown";
  return {
    ...chartAlert(alert, facts.windowEvents, times),
    lifecycle: alert.lifecycle,
    area,
    environmentId: alert.environmentId,
    compositeMode: condition.kind === "state" ? condition.compositeMode : undefined,
    scopeSummary: scopeSummary(alertParams.scope, area, alert.capabilityKey, condition.kind === "state" ? condition.components : undefined),
    compiledQuery: compiledQuery(alert, condition, alertParams),
    ...behavior(alert.expiresAt, now),
    channelIssues: channelIssues(alert.notifiers, byId, environmentType),
    resolvedByLabel: facts.resolvedByLabel,
    stoppedByLabel: facts.stoppedByLabel,
    notifiers: notifiersFor(alert.notifiers, byId),
    latestRaisedEventFacts: errorEvidence.length > 0 ? { occurrences: errorEvidence } : raised?.facts,
    occurrenceSummary,
    occurrenceCount: condition.kind === "occurrence" ? alert.occurrencesTotal : facts.raisedCount,
    countSinceRaise: occurrenceSummary?.countSinceRaise,
    firstEventAt: facts.firstEventAt ?? undefined,
    lastEventAt: latestDate(events[0]?.at, alert.lastOccurrenceAt),
    unit: capability?.unit,
    expiresAt: alert.expiresAt,
    reading: readingFor(currentReading, condition.kind, windowSec, raised),
    stateOutcome: stateOutcomeFor(currentReading, episode),
    currentReading,
    objectLink: objectLinkFor(alertParams.scope, condition, raised, facts.queueId),
    factsComponents: capability?.binding.compositeOf ? extractFactsComponents(currentReading, events, alert.evaluatorState) : null,
    effectiveParams: effectiveParams(alert, condition),
  };
}

/** A queue or a task its scope names, or the error the latest raise was for. */
function objectLinkFor(scope: AlertParams["scope"], condition: Condition, raised: AlertEvent | undefined, queueId: string | null): AlertDetailObjectLink | undefined {
  if (scope.type === "task") return { kind: "task", taskIdentifier: scope.taskIdentifier, name: scope.taskIdentifier };
  if (scope.type === "queue") return queueId ? { kind: "queue", friendlyId: queueId, name: scope.queue } : undefined;
  if (scope.type === "errorGroup") return { kind: "fingerprint", fingerprint: scope.fingerprint, name: scopeDetail(scope, "") };
  const fingerprint = condition.kind === "occurrence" ? eventFingerprint(raised?.facts) : undefined;
  return fingerprint ? { kind: "fingerprint", fingerprint, name: fingerprint.slice(0, 12) } : undefined;
}
