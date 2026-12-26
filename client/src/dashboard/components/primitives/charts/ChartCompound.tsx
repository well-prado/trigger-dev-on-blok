// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/primitives/charts/ChartCompound.tsx.
import { ChartBarRenderer } from "~/components/primitives/charts/ChartBar";
import { ChartLegendCompound } from "~/components/primitives/charts/ChartLegendCompound";
import { ChartLineRenderer } from "~/components/primitives/charts/ChartLine";
import { ChartRoot } from "~/components/primitives/charts/ChartRoot";
import { ChartZoom } from "~/components/primitives/charts/ChartZoom";
export type { ChartConfig } from "~/components/primitives/charts/Chart";
export type { ChartState } from "~/components/primitives/charts/Chart";

/**
 * Chart compound component for building flexible, composable charts.
 *
 * Components:
 * - `Chart.Root` - Main wrapper that provides context
 * - `Chart.Bar` - Bar chart renderer (use showLegend prop for legend)
 * - `Chart.Line` - Line/area chart renderer (use showLegend prop for legend)
 * - `Chart.Zoom` - Optional zoom overlay (rendered internally when enableZoom is set)
 *
 * Note: Chart.Legend is exported for advanced use cases but should typically
 * be enabled via the showLegend prop on Chart.Bar or Chart.Line.
 */
export const Chart = {
  Root: ChartRoot,
  Bar: ChartBarRenderer,
  Line: ChartLineRenderer,
  Legend: ChartLegendCompound,
  Zoom: ChartZoom,
};
