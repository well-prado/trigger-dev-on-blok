// From apps/webapp/app/routes/…alerts_.$alertId/alertDetailSeries.server.ts of Trigger.dev 4.9.10 (Apache-2.0); what the database holds is given to it.
import { alertParamsSchema, conditionSchema, getCapability, GROUP_CAPABILITY_KEY } from "../../monitoring-alerts/lib/contracts/index.ts";
import type { QueryRowRunner } from "../../monitoring-alerts/lib/evaluator.ts";
import { CUSTOM_QUERY_CAPABILITY, resolveAlertCapability } from "../../monitoring-alerts/lib/query-alerts/resolve.ts";
import { getHealthQuerySeries, getLimitTileSeries, type LimitTileSeries } from "./health-series.ts";
import type { Alert, AlertEvent } from "./kept.ts";
import { getQueryAlertSeries } from "./query-series.ts";
import { getMetricSeries, planHealthChartEvents } from "./series.ts";
import { buildHealthBands, healthEventsForBands, type HealthBandRow, type HealthQuerySeries, type MetricSeriesPoint } from "./series-types.ts";
import { healthBucketMs, type DetailWindow } from "./window.ts";

/** Of one more than these, its healthy time is not known. */
export const ALERT_EVENT_WINDOW_CAP = 1000;

export type AlertSeriesBundle = {
  metricSeriesEntries: [string, MetricSeriesPoint[]][];
  healthBands: HealthBandRow[];
  componentSeries: HealthQuerySeries[];
  limitTiles: LimitTileSeries[];
  queryGroups: string[];
  querySeriesMode: "threshold" | "absence" | "match" | undefined;
};
export const EMPTY_SERIES: AlertSeriesBundle = { metricSeriesEntries: [], healthBands: [], componentSeries: [], limitTiles: [], queryGroups: [], querySeriesMode: undefined };

type Asked = {
  alert: Alert;
  window: DetailWindow;
  runner: QueryRowRunner;
  /** The events of the window, oldest first, and the last one before it. */
  events: AlertEvent[];
  seed: AlertEvent | undefined;
};

async function stateSeries({ alert, window, runner, events, seed }: Asked): Promise<AlertSeriesBundle> {
  const capability = getCapability(alert.capabilityKey);
  const measured = capability?.binding.type === "query" && alert.capabilityKey !== GROUP_CAPABILITY_KEY ? capability : undefined;
  const input = measured && { alertId: alert.id, capability: measured, params: alert.params, condition: alert.condition, organizationId: alert.organizationId, projectId: alert.projectId, window };
  const [lines, tiles] = await Promise.all([
    input ? getHealthQuerySeries(input, runner).catch(() => undefined) : undefined,
    input ? getLimitTileSeries(input, runner).catch(() => []) : [],
  ]);
  const chart = planHealthChartEvents({
    seed,
    events,
    healthySince: alert.lifecycle === "active" && alert.lastEvaluatedAt ? alert.createdAt.getTime() : undefined,
    cap: ALERT_EVENT_WINDOW_CAP,
  });
  const healthBands = buildHealthBands(healthEventsForBands(chart.events), window.until.getTime(), window.since.getTime(), healthBucketMs(window, capability?.minCadenceSec ?? 300), chart.healthySince);
  return { ...EMPTY_SERIES, componentSeries: lines?.series ?? [], limitTiles: tiles, healthBands };
}

export async function readSeries(asked: Asked): Promise<AlertSeriesBundle> {
  const { alert, window, runner } = asked;
  const condition = conditionSchema.parse(alert.condition);
  if (condition.kind === "state") return stateSeries(asked);
  const { id, organizationId, projectId } = alert;
  const params = alertParamsSchema.parse(alert.params);
  if (alert.capabilityKey === CUSTOM_QUERY_CAPABILITY) {
    const series = await getQueryAlertSeries({ alert: { id, organizationId, projectId, params }, capability: resolveAlertCapability(alert), condition, window }, runner);
    const metricSeriesEntries = [...series];
    return { ...EMPTY_SERIES, metricSeriesEntries, queryGroups: params.querySignal?.groupColumns?.length ? metricSeriesEntries.map(([key]) => key) : [], querySeriesMode: params.querySignal?.mode };
  }
  const capability = getCapability(alert.capabilityKey);
  if (capability?.binding.type !== "query") return EMPTY_SERIES;
  return { ...EMPTY_SERIES, metricSeriesEntries: [...(await getMetricSeries({ alertId: id, capability, params, condition, organizationId, projectId, window }, runner))] };
}
