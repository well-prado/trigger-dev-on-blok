// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/alertSeriesTypes.ts.
export type MetricSeriesPoint = { bucket: number; value: number | null; key?: string };

export type ScopeType = "task" | "queue" | "fingerprint" | "queuePattern" | "all" | "errorGroup";

export function pickThresholdSeries(
  seriesMap: Map<string, MetricSeriesPoint[]>,
  scopeType: ScopeType
):
  | { series: MetricSeriesPoint[]; multi: false }
  | { seriesMap: Map<string, MetricSeriesPoint[]>; multi: true } {
  const isSingle =
    scopeType === "task" ||
    scopeType === "queue" ||
    scopeType === "fingerprint" ||
    scopeType === "errorGroup" ||
    scopeType === "all";
  if (isSingle) {
    return { series: seriesMap.get("__agg__") ?? [], multi: false };
  }
  return { seriesMap, multi: true };
}

export type QuietWindowBounds = { x1: number; x2: number } | null;

export type HealthBandRow = {
  bucket: number;
  degraded: 1 | null;
  healthy: 1 | null;
  unknown: 1 | null;
};

type HealthFinding = { type: string; severity: string };

export const HEALTH_BUCKET_MS = 4 * 60 * 60 * 1000;
const HEALTH_BAND_DAYS = 7;

function statusFromFindings(facts: Record<string, unknown>): "degraded" | "healthy" {
  const findings = Array.isArray(facts?.findings) ? (facts.findings as HealthFinding[]) : [];
  return findings.some((f) => f.severity === "warn" || f.severity === "crit")
    ? "degraded"
    : "healthy";
}

export function buildHealthBands(
  events: Array<{ at: Date; facts: Record<string, unknown> }>,
  now = Date.now(),
  startMs = now - HEALTH_BAND_DAYS * 24 * 60 * 60 * 1000,
  minBucketMs = HEALTH_BUCKET_MS,
  healthySince?: number
): HealthBandRow[] {
  const windowMs = now - startMs;
  const maxBuckets = (HEALTH_BAND_DAYS * 24 * 60 * 60 * 1000) / HEALTH_BUCKET_MS;
  const bucketMs = Math.max(minBucketMs, Math.ceil(windowMs / maxBuckets));
  const totalBuckets = Math.ceil(windowMs / bucketMs);

  const allSorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());

  let seedStatus: "degraded" | "healthy" | "unknown" = "unknown";
  for (const ev of allSorted) {
    if (ev.at.getTime() >= startMs) break;
    seedStatus = statusFromFindings(ev.facts);
  }

  const sorted = allSorted.filter((e) => e.at.getTime() >= startMs);

  function statusAt(atMs: number): "degraded" | "healthy" | "unknown" {
    let last: "degraded" | "healthy" | "unknown" =
      seedStatus === "unknown" && healthySince !== undefined && atMs > healthySince
        ? "healthy"
        : seedStatus;
    for (const ev of sorted) {
      if (ev.at.getTime() > atMs) break;
      last = statusFromFindings(ev.facts);
    }
    return last;
  }

  const rows: HealthBandRow[] = [];
  for (let i = 0; i < totalBuckets; i++) {
    const bucketStart = startMs + i * bucketMs;
    const endStatus = statusAt(bucketStart + bucketMs);
    // A degraded stretch shorter than a bucket still marks the bucket.
    const status = sorted.some(
      (ev) =>
        ev.at.getTime() > bucketStart &&
        ev.at.getTime() <= bucketStart + bucketMs &&
        statusFromFindings(ev.facts) === "degraded"
    )
      ? "degraded"
      : endStatus;
    rows.push({
      bucket: bucketStart,
      degraded: status === "degraded" ? 1 : null,
      healthy: status === "healthy" ? 1 : null,
      unknown: status === "unknown" ? 1 : null,
    });
  }
  return rows;
}

export type HealthQuerySeries = {
  key: string;
  label: string;
  threshold: number;
  points: MetricSeriesPoint[];
};
