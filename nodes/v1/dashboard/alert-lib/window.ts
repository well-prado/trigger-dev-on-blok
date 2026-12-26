// From apps/webapp/app/components/alerts/alertDetailWindow.ts of Trigger.dev 4.9.10 (Apache-2.0), with timeFilterFromTo of components/runs/v3/SharedFilters.tsx.
import parse from "parse-duration";
import { windowBucketSeconds } from "./series.ts";

const DETAIL_DEFAULT_PERIOD = "7d";
const DAY_MS = 86_400_000;
const MAX_WINDOW_DAYS = 90;
const MIN_HEALTH_BUCKET_MS = 5 * 60 * 1000;

export type DetailWindow = { since: Date; until: Date };
type Asked = { period?: string; from?: number; to?: number };

function timeFilterFromTo({ period, from, to }: Asked, now: number): { from: Date; to: Date } {
  if (period) return { from: new Date(now - parse(period)!), to: new Date(now) };
  const until = to === undefined ? new Date(now) : new Date(to);
  return { from: from === undefined ? new Date(now - 7 * DAY_MS) : new Date(from), to: until };
}

export function alertDetailWindow(
  params: Asked,
  lifetime: DetailWindow | undefined,
  createdAt: Date | undefined,
  now: number
): DetailWindow & { isLifetime: boolean; explicitTo?: boolean; clamped?: true } {
  const clampSince = (since: Date, until: Date) => {
    const floor = until.getTime() - MAX_WINDOW_DAYS * DAY_MS;
    return since.getTime() < floor ? { since: new Date(floor), clamped: true as const } : { since };
  };
  const period = params.period && parse(params.period) ? params.period : undefined;
  const hasParam = period !== undefined || params.from !== undefined || params.to !== undefined;
  if (lifetime && !hasParam) {
    return { ...lifetime, ...clampSince(lifetime.since, lifetime.until), isLifetime: true };
  }
  const { from, to } = timeFilterFromTo({ ...params, period }, now);
  const since = !period && params.from === undefined ? new Date(to.getTime() - parse(DETAIL_DEFAULT_PERIOD)!) : from;
  const custom = params.from !== undefined || params.to !== undefined;
  const fromCreation = !lifetime && !custom && createdAt && createdAt > since && createdAt < to;
  const periodStart = clampSince(since, to);
  return {
    ...clampSince(fromCreation ? createdAt : since, to),
    ...(periodStart.clamped ? { clamped: true as const } : {}),
    until: to,
    isLifetime: false,
    explicitTo: params.to !== undefined,
  };
}

export const healthBucketMs = (window: DetailWindow, cadenceSec: number) => Math.max(MIN_HEALTH_BUCKET_MS, windowBucketSeconds(window, cadenceSec) * 1000);
