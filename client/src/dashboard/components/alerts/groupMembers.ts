// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/groupMembers.ts.
import type { HealthBandRow, HealthQuerySeries, MetricSeriesPoint } from "~/components/alerts/alertSeriesTypes";
import { hasTileData, type LimitTileSeries } from "~/components/alerts/limitTiles";
import type { ChartAlert } from "~/data.gen";

export type AlertSeriesBundle = {
  metricSeriesEntries: [string, MetricSeriesPoint[]][];
  healthBands: HealthBandRow[];
  componentSeries: HealthQuerySeries[];
  limitTiles: LimitTileSeries[];
  queryGroups: string[];
  querySeriesMode: "threshold" | "absence" | "match" | undefined;
};

export type GroupMemberTile = AlertSeriesBundle & {
  id: string;
  name: string;
  alert: ChartAlert;
  createdAt: Date;
};

export function tileHasData(tile: GroupMemberTile): boolean {
  if (tile.alert.kind === "state") {
    return (
      tile.healthBands.some((b) => b.healthy || b.degraded) ||
      tile.componentSeries.some((s) => s.points.some((p) => typeof p.value === "number")) ||
      tile.limitTiles.some((t) => !t.failed && hasTileData(t.points))
    );
  }
  return tile.metricSeriesEntries.some(([, points]) =>
    points.some((p) => typeof p.value === "number")
  );
}
