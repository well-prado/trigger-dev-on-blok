// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.$alertId/editNotifierOptions.ts.
export type NotifierOption = { key: string; label: string; disabled?: boolean };

export type EditableChannel = { id: string; name: string; type: string };

export type NotifierRef = { key: string; label: string };

export function buildNotifierOptions(
  channels: EditableChannel[],
  currentNotifiers: NotifierRef[]
): NotifierOption[] {
  const enabledIds = new Set(channels.map((ch) => ch.id));
  const channelOptions: NotifierOption[] = channels.map((ch) => ({
    key: `channel:${ch.id}`,
    label: ch.name,
  }));
  for (const notifier of currentNotifiers) {
    if (!notifier.key.startsWith("channel:")) continue;
    const channelId = notifier.key.slice("channel:".length);
    if (!enabledIds.has(channelId)) {
      channelOptions.push({
        key: notifier.key,
        label: `${notifier.label} (disabled)`,
        disabled: true,
      });
    }
  }
  return channelOptions;
}
