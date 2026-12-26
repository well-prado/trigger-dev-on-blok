// From apps/webapp/app/presenters/v3/alertListRow.ts of Trigger.dev 4.9.10 (Apache-2.0); with components/alerts/alertsListFilters.ts and the areas of domainIcons.ts.
import parse from "parse-duration";
import type { AlertParams } from "../../monitoring-alerts/lib/contracts/index.ts";
import { episodeFromTimes, type AlertEpisodeState } from "./episode.ts";
import { CLEARING_EVENTS } from "./series-types.ts";

export type AlertArea = "queues" | "errors" | "health" | "limits" | "runs" | "query" | "grouped";

export const AREA_LABEL: Record<AlertArea, string> = {
  queues: "Queues",
  errors: "Errors",
  health: "Health",
  limits: "Limits",
  runs: "Runs",
  query: "Custom",
  grouped: "Grouped",
};

export function isAlertArea(value: string): value is AlertArea {
  return value in AREA_LABEL;
}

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

export function rowMatchesStatus(row: AlertListRow, status: AlertListRowStatus): boolean {
  return row.status === status;
}

const STATUS_SORT_RANK: Record<AlertListRowStatus, number> = {
  needs_attention: 0,
  active: 1,
  inactive: 2,
};

function toEpoch(d: Date | string): number {
  return typeof d === "string" ? new Date(d).getTime() : d.getTime();
}

export function compareAlertRows(a: AlertListRow, b: AlertListRow): number {
  const rankDiff = STATUS_SORT_RANK[a.status] - STATUS_SORT_RANK[b.status];
  if (rankDiff !== 0) return rankDiff;
  const timeDiff = toEpoch(b.lastActivityAt) - toEpoch(a.lastActivityAt);
  if (timeDiff !== 0) return timeDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const RAISING_EVENTS = new Set(["raised"]);

export function buildStateBuckets(
  events: Array<{ type: string; at: Date }>,
  sinceMs: number,
  bucketMs: number,
  count: number,
  raisedSince?: number
): AlertStateBucket[] {
  const sorted = events
    .filter((e) => RAISING_EVENTS.has(e.type) || CLEARING_EVENTS.has(e.type))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  let raised = false;
  let i = 0;
  while (i < sorted.length && sorted[i]!.at.getTime() < sinceMs) {
    raised = RAISING_EVENTS.has(sorted[i]!.type);
    i++;
  }
  const buckets: AlertStateBucket[] = [];
  for (let b = 0; b < count; b++) {
    const start = sinceMs + b * bucketMs;
    let any = raised;
    while (i < sorted.length && sorted[i]!.at.getTime() < start + bucketMs) {
      raised = RAISING_EVENTS.has(sorted[i]!.type);
      any ||= raised;
      i++;
    }
    if (raisedSince !== undefined && start + bucketMs > raisedSince) any = true;
    buckets.push({ date: start, raised: any });
  }
  return buckets;
}

export function episodeSummary(params: {
  status: AlertListRowStatus;
  inactiveReason?: AlertListRow["inactiveReason"];
  raisedAt: Date | null;
  recoveredAt: Date | null;
  resolvedAt: Date | null;
  stoppedAt: Date | null;
  expiresAt: Date | null;
  observedCondition?: AlertEpisodeState["observedCondition"];
}): AlertEpisodeSummary | undefined {
  const recoveredAt =
    episodeFromTimes(
      { raisedAt: params.raisedAt, recoveredAt: params.recoveredAt },
      params.observedCondition
        ? {
            attention: params.status === "needs_attention" ? "needs_attention" : "clear",
            observedCondition: params.observedCondition,
          }
        : undefined
    ).recoveredAt ?? undefined;
  if (params.status === "needs_attention" && params.raisedAt) {
    return { kind: "raised", at: params.raisedAt, recoveredAt };
  }
  if (params.status !== "inactive") return undefined;

  switch (params.inactiveReason) {
    case "completed":
      return params.resolvedAt
        ? {
            kind: "resolved",
            at: params.resolvedAt,
            recoveredAt,
          }
        : undefined;
    case "stopped":
      return params.stoppedAt ? { kind: "stopped", at: params.stoppedAt } : undefined;
    case "expired":
      return { kind: "expired", at: params.expiresAt };
    default:
      return undefined;
  }
}

export type AreaFilterValue = AlertArea | "unknown";

export function isWithinPeriod(
  lastActivityAt: Date | string,
  period: string | undefined,
  now: number = Date.now()
): boolean {
  if (!period) return true;
  const ms = parse(period);
  if (!ms) return true;
  return new Date(lastActivityAt).getTime() >= now - ms;
}

export function matchesAreas(area: string, areas: AreaFilterValue[]): boolean {
  if (areas.length === 0) return true;
  return isAlertArea(area) ? areas.includes(area) : areas.includes("unknown");
}

export const MAX_LIST_ALERTS = 500;
export const DEFAULT_PERIOD = "7d";
const ALL_PERIODS = "all";
const STATUS_VALUES = ["needs_attention", "active", "inactive"];
const AREA_VALUES = ["queues", "errors", "runs", "health", "limits", "query", "grouped", "unknown"];

function splitList(value: string | null, allowed: string[]): string[] {
  if (!value) return [];
  return value.split(",").filter((v) => allowed.includes(v));
}

function parseTimestamp(value: string | null): number | undefined {
  const n = value ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export function parseAlertsListSearchParams(params: URLSearchParams) {
  const period = params.get("period");
  const from = parseTimestamp(params.get("from"));
  const to = parseTimestamp(params.get("to"));
  const custom = from !== undefined || to !== undefined;
  return {
    statuses: splitList(params.get("statuses"), STATUS_VALUES),
    areas: splitList(params.get("areas"), AREA_VALUES) as AreaFilterValue[],
    period: custom
      ? undefined
      : period === ALL_PERIODS
        ? undefined
        : period && parse(period)
          ? period
          : DEFAULT_PERIOD,
    from,
    to,
  };
}

export function filterAlertRows(
  alerts: AlertListRow[],
  filters: {
    search: string;
    statuses: AlertListRowStatus[];
    areas: AreaFilterValue[];
    period: string | undefined;
    from?: number;
    to?: number;
  },
  now?: number
): AlertListRow[] {
  const { search, statuses, areas, period, from, to } = filters;
  const needle = search.trim().toLowerCase();
  return alerts
    .filter((alert) => {
      if (!matchesAreas(alert.area, areas)) return false;
      const at = alert.lastEventAt ?? alert.lastActivityAt;
      if (!isWithinPeriod(at, period, now)) return false;
      const time = new Date(at).getTime();
      if (from !== undefined && time < from) return false;
      if (to !== undefined && time > to) return false;
      if (statuses.length > 0 && !statuses.some((s) => rowMatchesStatus(alert, s))) return false;
      if (needle && !`${alert.name} ${alert.conditionSummary}`.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    })
    .sort(compareAlertRows);
}
