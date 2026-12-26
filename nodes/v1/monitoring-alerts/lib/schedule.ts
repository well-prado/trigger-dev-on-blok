// From apps/webapp/app/v3/services/alerts/engine/alertSchedule.ts of Trigger.dev 4.9.10 (Apache-2.0); only where it imports from changed.
export const DEFAULT_DISTRIBUTION_WINDOW_SEC = 30;
export function fnv1a32(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash = Math.imul(hash ^ input.charCodeAt(i), 16777619) >>> 0;
  }
  return hash;
}

export function alertPhaseOffsetMs(
  alertId: string,
  windowSec: number = DEFAULT_DISTRIBUTION_WINDOW_SEC
): number {
  if (!Number.isFinite(windowSec) || windowSec <= 0) return 0;
  return fnv1a32(alertId) % (windowSec * 1000);
}

export function capCadenceSec(cadenceSec: number, capSec?: number): number {
  return Math.min(cadenceSec, capSec ?? Infinity);
}

export function nextEvaluationAt(params: {
  previousDueAt: Date | null;
  cadenceSec: number;
  now: Date;
  alertId: string;
  windowSec?: number;
}): Date {
  const { previousDueAt, cadenceSec, now, alertId, windowSec } = params;
  if (!previousDueAt) return now;

  const cadenceMs = cadenceSec * 1000;
  const phaseMs = alertPhaseOffsetMs(alertId, windowSec);
  const k = Math.floor((now.getTime() - phaseMs) / cadenceMs) + 1;
  return new Date(k * cadenceMs + phaseMs);
}
