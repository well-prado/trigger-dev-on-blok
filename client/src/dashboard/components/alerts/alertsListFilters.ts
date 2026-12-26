// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertsListFilters.ts.
import parse from "parse-duration";
import type { AlertArea } from "~/components/alerts/domainIcons";

export type AreaFilterValue = AlertArea | "unknown";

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

export function serializeAlertsListFilters(filters: {
  statuses?: string[];
  areas?: string[];
  period?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if ("statuses" in filters) {
    out.statuses = filters.statuses?.length ? filters.statuses.join(",") : undefined;
  }
  if ("areas" in filters) {
    out.areas = filters.areas?.length ? filters.areas.join(",") : undefined;
  }
  if ("period" in filters) {
    const custom = filters.from !== undefined || filters.to !== undefined;
    out.period =
      custom || filters.period === DEFAULT_PERIOD ? undefined : (filters.period ?? ALL_PERIODS);
    out.from = filters.from;
    out.to = filters.to;
  }
  return out;
}
