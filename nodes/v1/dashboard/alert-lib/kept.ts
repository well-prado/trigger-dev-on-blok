import { dated, type Alert as Evaluated, type Kept as KeptTimes } from "../../monitoring-alerts/lib/alert.ts";
import type { AlertEventType } from "../../monitoring-alerts/lib/contracts/index.ts";
import type { Environment } from "../../trql/lib/ask.ts";

/** An alert as the screens read it: all that is kept of it, with its times as dates. */
export type Alert = Evaluated & {
  lastEvaluatedAt: Date | null;
  observedConditionChangedAt: Date | null;
  resolvedBy: string | null;
  stoppedAt: Date | null;
  stoppedBy: string | null;
  lastOccurrenceAt: Date | null;
  occurrencesSinceRaise: number;
  occurrencesTotal: number;
};
export type AlertEvent = { id: string; type: AlertEventType; at: Date; actorId: string | null; facts: Record<string, unknown> };
export type EventTimes = { latest: Date | null; raised: Date | null; recovered: Date | null };

const time = (text: string | null) => (text ? new Date(text) : null);
export type Kept = Record<string, unknown>;
type Said<T> = { [K in keyof T]: Extract<T[K], Date> extends never ? T[K] : string | Exclude<T[K], Date> };

export function readAlert(kept: Kept): Alert {
  const more = Object.fromEntries(["lastEvaluatedAt", "observedConditionChangedAt", "stoppedAt", "lastOccurrenceAt"].map((name) => [name, time(kept[name] as string | null)]));
  return { ...dated<Evaluated>(kept as KeptTimes<Evaluated>), ...more } as Alert;
}
export const readEvent = (said: Said<AlertEvent>): AlertEvent => ({ ...said, at: new Date(said.at), facts: said.facts ?? {} });
export const readTimes = (said: Said<EventTimes>): EventTimes => ({ latest: time(said.latest), raised: time(said.raised), recovered: time(said.recovered) });
export type { Environment, Said };
