// The shapes of packages/core/src/v3/schemas/reports.ts, which the clients read an answer in JSON with.

export type Severity = "ok" | "warn" | "crit";
export type Unit = "ms" | "count" | "ratio" | "perMin";
/** A code resolved to a human string by the renderer's message table. */
export type ReasonCode = string;
export type Delta = { dir: "up" | "down" | "flat"; mult?: number };
export type Metric = {
  id: string;
  value: number;
  unit: Unit;
  aggregation?: "p95" | "rate" | "ratio" | "count";
  /** baseline; renderer formats "(normal ~7s)". */
  normal?: number;
  delta?: Delta;
  /** "estimated" = a proxy (e.g. pending backlog), shown informational-only. */
  series?: { points: number[]; kind: "measured" | "estimated" };
  breakdown?: Record<string, number>;
  /** shown on a cause line INSTEAD of "(normal ~x)", e.g. "pinned 40 of last 60 min". */
  annotation?: { code: ReasonCode; value?: number };
  /** "unknown" means `value` is a placeholder a consumer must not read as real. Absent = measured. */
  availability?: "measured" | "unknown";
  severity: Severity;
};
export type Recommendation = { code: ReasonCode; link?: string };
/** A footer line: an action, or the "do nothing" option (carries value). */
export type FooterEntry = { code: ReasonCode; link?: string; value?: number };
/** A ruled-out cause + its evidence, e.g. "not your code" (never emitted without evidence). */
export type Exclusion = { code: ReasonCode; evidence?: Record<string, number> };
/** A measured fact backing the verdict. */
export type Observation = { code: ReasonCode; evidence?: Record<string, number> };
export type Finding = {
  type: string;
  severity: Severity;
  reason: ReasonCode;
  /** Code for the "read:" line. Built last, may span findings. */
  read?: ReasonCode;
  /** metric ids this finding covers, in causal order when degraded. */
  metricIds: string[];
  recommendation?: Recommendation;
  hedge?: Recommendation;
  /** contiguous breach window of the driving metric -> "(last 40 min)". */
  anomalyWindow?: { minutes: number; touchesEnd: boolean };
  /** Which dimension and key own the problem. `of` is the denominator label the renderer prints. */
  attribution?: { dim: string; key: string; share: number; of: string };
  exclusions?: Exclusion[];
  observations?: Observation[];
};
export type SummaryStatement = { findingType: string; severity: Severity; reason?: ReasonCode };
export type ReportViewModel = {
  title: string;
  scope: string;
  period: string;
  baselineLabel?: string;
  generatedAt: string;
  windowMinutes: number;
  summary: { severity: Severity; statements: SummaryStatement[] };
  findings: Finding[];
  metrics: Metric[];
  /** dense structured payload for agents. */
  facts: Record<string, unknown>;
  links: { key: string; label: string; url: string }[];
  /** dominant finding's action + optional "do nothing" option. Max two entries. */
  footer: FooterEntry[];
};

/** Direction and rounded multiplier of `value` against a `normal` baseline. */
export function delta(value: number, normal: number | undefined): Delta {
  if (normal === undefined || !Number.isFinite(normal) || normal === 0) {
    return { dir: "flat" };
  }
  const diff = value - normal;
  const dir = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  return { dir, mult: Math.round(value / normal) };
}

/** Severity of a scalar `x` against ascending warn/crit thresholds. */
export function classifySeverity(x: number, t: { warn: number; crit: number }): Severity {
  if (x >= t.crit) return "crit";
  if (x >= t.warn) return "warn";
  return "ok";
}

const SEVERITY_RANK: Record<Severity, number> = { ok: 0, warn: 1, crit: 2 };

export function maxSeverity(...severities: Severity[]): Severity {
  return severities.reduce<Severity>(
    (acc, s) => (SEVERITY_RANK[s] > SEVERITY_RANK[acc] ? s : acc),
    "ok"
  );
}

export function isOk(severity: Severity): boolean {
  return severity === "ok";
}

/**
 * Trailing contiguous run of buckets breaching `threshold`, in minutes. `below: true` counts at or
 * under it. `bucketMinutes` and `timestampsMs` make it gap-aware; without them the series is gap-free.
 */
export function anomalyWindow(
  series: number[],
  threshold: number,
  windowMinutes: number,
  options?: { below?: boolean; bucketMinutes?: number; timestampsMs?: number[] }
): { minutes: number; touchesEnd: boolean } | undefined {
  if (series.length === 0) return undefined;
  const bucketMinutes = options?.bucketMinutes;
  const perBucket =
    bucketMinutes !== undefined && bucketMinutes > 0
      ? bucketMinutes
      : windowMinutes / series.length;
  const breaches = options?.below ? (v: number) => v <= threshold : (v: number) => v >= threshold;
  // A gap larger than about one cadence is a dropped bucket and must not extend the run.
  const timestamps = options?.timestampsMs;
  const maxGapMs =
    timestamps && timestamps.length === series.length && bucketMinutes
      ? bucketMinutes * 60_000 * 1.5
      : undefined;
  const adjacent = (i: number) =>
    maxGapMs === undefined || i === 0 || timestamps![i] - timestamps![i - 1] <= maxGapMs;

  let longest = 0;
  let current = 0;
  let touchesEnd = false;
  for (let i = 0; i < series.length; i++) {
    if (breaches(series[i])) {
      current = adjacent(i) ? current + 1 : 1;
      longest = Math.max(longest, current);
      if (i === series.length - 1) touchesEnd = true;
    } else {
      current = 0;
    }
  }
  if (longest === 0) return undefined;
  // Use the trailing length when the run reaches the latest bucket, so a mid-window run can't inflate it.
  const runBuckets = touchesEnd ? current : longest;
  return { minutes: Math.round(runBuckets * perBucket), touchesEnd };
}
