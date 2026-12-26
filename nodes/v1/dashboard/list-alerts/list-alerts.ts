// As apps/webapp/app/presenters/v3/AlertsListPresenter.server.ts of Trigger.dev 4.9.10; what the database holds is given to it.
import { channelIssues, channelsById, type NotifierChannel } from "../alert-lib/channels.ts";
import { readAlert, readTimes, type Alert, type EventTimes, type Kept, type Said } from "../alert-lib/kept.ts";
import { queryAlertPrefill } from "../alert-lib/prefill.ts";
import {
  buildStateBuckets, compareAlertRows, episodeSummary, filterAlertRows, MAX_LIST_ALERTS, parseAlertsListSearchParams, type AlertListRow, type AlertListRowStatus,
} from "../alert-lib/rows.ts";
import { conditionSummary } from "../alert-lib/summaries.ts";
import { alertParamsSchema, displayStatus, getCapability, notifierRefKey, type Condition } from "../../monitoring-alerts/lib/contracts/index.ts";

type Listed = { alert: Kept; times: Said<EventTimes>; events: { type: string; at: string }[] };
type Input = {
  listed: { alerts: Listed[]; channels: NotifierChannel[]; environmentType: string; hasLegacyAlerts: boolean; hasMigratableLegacyAlerts: boolean } | null;
  asked: Record<string, string>;
  otherwise?: object | null;
  since: number;
};
type Item = { alert: Alert; events: Listed["events"]; row: AlertListRow };

const PAGE = 50;
const BUCKETS = { count: 24, ms: 7_200_000 };

const newest = (dates: (Date | null)[]) => dates.reduce((a, b) => (a && b ? (b > a ? b : a) : (a ?? b)), null);

function toRow(alert: Alert, { latest, raised, recovered }: EventTimes): AlertListRow {
  const capability = getCapability(alert.capabilityKey);
  const status = displayStatus(alert.lifecycle, alert.attention);
  const inactiveReason = status.status === "inactive" ? status.reason : undefined;
  const params = alertParamsSchema.safeParse(alert.params);
  const { resolvedAt, stoppedAt, expiresAt, observedCondition, lastOccurrenceAt } = alert;
  return {
    id: alert.id,
    name: alert.name ?? capability?.title ?? alert.capabilityKey,
    area: capability?.area ?? "unknown",
    conditionSummary: conditionSummary(alert.condition as Condition, capability?.unit, capability?.title),
    capabilityKey: alert.capabilityKey,
    capabilityTitle: capability?.title ?? alert.capabilityKey,
    environmentId: alert.environmentId,
    scope: params.success ? params.data.scope : undefined,
    status: status.status,
    groupId: alert.groupId,
    inactiveReason,
    lastEventAt: newest([latest, lastOccurrenceAt]),
    notifierCount: alert.notifiers.length,
    notifierKeys: alert.notifiers.map(notifierRefKey),
    episode: episodeSummary({ status: status.status, inactiveReason, raisedAt: raised, recoveredAt: recovered, resolvedAt, stoppedAt, expiresAt, observedCondition }),
    expiresAt,
    lastActivityAt: newest([latest, lastOccurrenceAt, stoppedAt, resolvedAt, alert.createdAt])!,
  };
}

/** The state of an alert in each two hours of the last two days. */
function buckets({ alert, events }: Item, since: number) {
  const met = alert.lifecycle === "active" && alert.attention === "needs_attention" && alert.observedCondition === "met";
  return buildStateBuckets(events.map(({ type, at }) => ({ type, at: new Date(at) })), since, BUCKETS.ms, BUCKETS.count, met ? alert.observedConditionChangedAt?.getTime() : undefined);
}

export default function execute({ listed, asked, since, otherwise }: Input, ctx: { now: number }) {
  if (!listed) return { shown: otherwise ?? null };
  const search = new URLSearchParams(asked);
  const filters = parseAlertsListSearchParams(search);
  const items: Item[] = listed.alerts.slice(0, MAX_LIST_ALERTS).map(({ alert: kept, times, events }) => {
    const alert = readAlert(kept);
    return { alert, events, row: toRow(alert, readTimes(times)) };
  });
  const statuses = filters.statuses as AlertListRowStatus[];
  const wanted = items.filter(({ row }) => statuses.length === 0 || statuses.includes(row.status)).sort((a, b) => compareAlertRows(a.row, b.row));
  const kept = new Set(filterAlertRows(wanted.map(({ row }) => row), { ...filters, search: search.get("search") ?? "", statuses }, ctx.now).map(({ id }) => id));
  const sorted = wanted.filter(({ row }) => kept.has(row.id));
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const page = Math.min(Math.max(1, Math.floor(Number(search.get("page"))) || 1), totalPages);
  const visible = sorted.slice((page - 1) * PAGE, page * PAGE);
  const channels = channelsById(listed.channels);
  const { hasLegacyAlerts, hasMigratableLegacyAlerts } = listed;
  return {
    shown: JSON.parse(JSON.stringify({
      mode: "new",
      alerts: visible.map(({ row }) => row),
      stateBuckets: Object.fromEntries(visible.map((item) => [item.alert.id, buckets(item, since)])),
      channelIssueIds: visible.filter(({ alert }) => channelIssues(alert.notifiers, channels, listed.environmentType).length > 0).map(({ alert }) => alert.id),
      hasLegacyAlerts, hasMigratableLegacyAlerts, page, totalPages,
      truncated: listed.alerts.length > MAX_LIST_ALERTS,
      canWrite: true,
      agentAvailable: false,
      queryAlert: search.get("source") === "query" ? queryAlertPrefill(search) : null,
    })),
  };
}
