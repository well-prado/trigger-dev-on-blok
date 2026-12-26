// As the loader of the page of an alert and apps/webapp/app/v3/services/alerts/engine/currentReading.server.ts of Trigger.dev 4.9.10.
import type { Context } from "../../clickhouse/lib/clickhouse.ts";
import { conditionSchema, GROUP_CAPABILITY_KEY } from "../../monitoring-alerts/lib/contracts/index.ts";
import { createEvaluateBinding } from "../../monitoring-alerts/lib/binding.ts";
import type { QueryRowRunner } from "../../monitoring-alerts/lib/evaluator.ts";
import { resolveAlertCapability } from "../../monitoring-alerts/lib/query-alerts/resolve.ts";
import { ask } from "../../trql/lib/ask.ts";
import type { NotifierChannel } from "../alert-lib/channels.ts";
import { alertDetail, alertDetailName, chartAlert, type AlertFacts, type CurrentReading } from "../alert-lib/detail.ts";
import { readAlert, readEvent, readTimes, type Alert, type AlertEvent, type Environment, type EventTimes, type Kept, type Said } from "../alert-lib/kept.ts";
import { EMPTY_SERIES, readSeries } from "../alert-lib/read-series.ts";
import { alertLifetimeWindow } from "../alert-lib/series.ts";
import { alertDetailWindow, type DetailWindow } from "../alert-lib/window.ts";

type Event = Said<AlertEvent>;
type History = Record<string, { times: Said<EventTimes>; shown: Event[]; all: Event[]; seed: Event | null }>;
type Opened = {
  alert: Kept; environment: Environment; environmentType: string; channels: (NotifierChannel & { type: string })[]; members: Kept[]; memberOf: { id: string; name: string } | null;
  hasLegacyAlerts: boolean; hasMigratableLegacyAlerts: boolean;
  facts: { events: Event[]; firstEventAt: string | null; raisedCount: number; resolvedByLabel: string | null; stoppedByLabel: string | null; queueId: string | null };
};
type Input = { opened: Opened; asked: Record<string, string> };
type Ctx = Context & { now: number; sql: (text: string, params: unknown[]) => Promise<{ rows: { history: History }[] }> };

/** What the alert sees right now. Nothing of it is kept. */
async function readNow(alert: Alert, members: Alert[], runner: QueryRowRunner, observedAt: Date): Promise<CurrentReading> {
  const resolved = conditionSchema.parse(alert.condition).kind === "occurrence" ? undefined : resolveAlertCapability(alert);
  if (!resolved) return { status: "unavailable", observedAt };
  if (resolved.unavailable) {
    const { reason, code } = resolved.unavailable;
    return { status: "available", result: { kind: "stateful", outcome: "unavailable", facts: { unavailableReason: reason, unavailableCode: code } }, observedAt };
  }
  try {
    const evaluate = createEvaluateBinding({ runner, now: () => observedAt, members });
    return { status: "available", result: (await evaluate(alert, resolved.capability)).result, observedAt };
  } catch (err) {
    return { status: "unavailable", observedAt, lastError: (err as Error).message.slice(0, 500) };
  }
}

const number = (text?: string) => {
  const ms = text ? parseInt(text, 10) : NaN;
  return Number.isNaN(new Date(ms).getTime()) ? undefined : ms;
};
function windowOf(alert: Alert, asked: Input["asked"], now: number) {
  const ofState = (alert.condition as { kind?: string }).kind === "state";
  return alertDetailWindow({ period: asked.period, from: number(asked.from), to: number(asked.to) }, alertLifetimeWindow(alert, new Date(now)), ofState ? undefined : alert.createdAt, now);
}

const seriesOf = (alert: Alert, window: DetailWindow, runner: QueryRowRunner, { all, seed }: History[string]) =>
  readSeries({ alert, window, runner, events: all.map(readEvent), seed: seed ? readEvent(seed) : undefined }).catch(() => EMPTY_SERIES);

export default async function execute({ opened, asked }: Input, ctx: Ctx) {
  const { environment, facts, channels, environmentType, memberOf, hasLegacyAlerts, hasMigratableLegacyAlerts } = opened;
  const runner: QueryRowRunner = async (query, _, range, more = {}) =>
    (await ask({ query, environment, from: range.from, to: range.to, alert: { fullRetention: more.fullRetention, windows: more.windowConditions } }, ctx)).rows;
  const now = new Date(ctx.now);
  const alert = readAlert(opened.alert);
  const members = opened.members.map(readAlert);
  const window = windowOf(alert, asked, ctx.now);
  const ids = JSON.stringify([alert, ...members].map(({ id }) => id));
  const { history } = (await ctx.sql("SELECT alert_history($1, CAST($2 AS timestamptz), CAST($3 AS timestamptz)) AS history", [ids, window.since.toISOString(), window.until.toISOString()])).rows[0]!;
  const own = history[alert.id]!;
  const isGroup = alert.capabilityKey === GROUP_CAPABILITY_KEY;
  const [reading, series, tiles] = await Promise.all([
    readNow(alert, members, runner, now),
    isGroup ? EMPTY_SERIES : seriesOf(alert, window, runner, own),
    Promise.all(isGroup ? members.map(async (member) => {
      const { times, shown, ...rest } = history[member.id]!;
      const drawn = chartAlert(member, shown.map(readEvent), readTimes(times));
      return { ...(await seriesOf(member, window, runner, { times, shown, ...rest })), id: member.id, name: drawn.name, alert: drawn, createdAt: member.createdAt };
    }) : []),
  ]);
  const known: AlertFacts = {
    ...facts, channels, environmentType, events: facts.events.map(readEvent), windowEvents: own.shown.map(readEvent), times: readTimes(own.times), firstEventAt: facts.firstEventAt ? new Date(facts.firstEventAt) : null,
  };
  const detail = alertDetail(alert, known, reading, now);
  const memberList = members.map((member) => ({ id: member.id, name: alertDetailName(member) }));
  return {
    shown: JSON.parse(JSON.stringify({
      hasLegacyAlerts, hasMigratableLegacyAlerts,
      alert: isGroup ? { ...detail, scopeSummary: `Group · ${memberList.map(({ name }) => name).join(", ")}` } : detail,
      ...series,
      members: memberList, memberTiles: { tiles }, memberOf,
      channels: channels.filter((one) => one.enabled && one.connected && one.environmentTypes.includes(environmentType)).map(({ id, name, type }) => ({ id, name, type })),
      now, window, createdAt: alert.createdAt, permissions: { canWrite: true },
    })),
  };
}
