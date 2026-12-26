// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/limitTiles.ts.
import type { MetricSeriesPoint } from "~/components/alerts/alertSeriesTypes";
import { getCapability } from "~/internal/alert-contracts";

export type LimitTileSeries = {
  key: string;
  label: string;
  threshold: number | null;
  points: MetricSeriesPoint[];
  failed?: boolean;
};

export function isLimitComponent(key: string): boolean {
  const capability = getCapability(key);
  return !!capability && capability.area === "limits" && !capability.binding.compositeOf;
}

export function isLimitsComposite(key: string): boolean {
  const capability = getCapability(key);
  return !!capability && capability.area === "limits" && !!capability.binding.compositeOf;
}

export function hasTileData(points: MetricSeriesPoint[]): boolean {
  return points.some((p) => p.value !== null);
}
