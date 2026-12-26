// From apps/webapp/app/v3/services/alerts/alertChannelIssues.server.ts of Trigger.dev 4.9.10 (Apache-2.0); the channels are given to it.
import type { NotifierRef } from "../../monitoring-alerts/lib/contracts/index.ts";

/** `connected`: false for a channel in Slack whose workspace is gone. */
export type NotifierChannel = { id: string; name: string; enabled: boolean; connected: boolean; environmentTypes: string[] };
export type ChannelIssue = { channelId: string; name: string | null; reason: "disabled" | "environment" | "integration" | "deleted" };

function issueReason(channel: NotifierChannel | undefined, environmentType: string): ChannelIssue["reason"] | null {
  if (!channel) return "deleted";
  if (!channel.enabled) return "disabled";
  if (!channel.environmentTypes.includes(environmentType)) return "environment";
  return channel.connected ? null : "integration";
}

export const channelsById = (channels: NotifierChannel[]) => new Map(channels.map((channel) => [channel.id, channel]));

export function channelIssues(notifiers: NotifierRef[], channels: Map<string, NotifierChannel>, environmentType: string): ChannelIssue[] {
  const ids = new Set(notifiers.flatMap((notifier) => (notifier.type === "channel" ? [notifier.channelId] : [])));
  return [...ids].flatMap((channelId) => {
    const channel = channels.get(channelId);
    const reason = issueReason(channel, environmentType);
    return reason ? [{ channelId, name: channel?.name ?? null, reason }] : [];
  });
}
