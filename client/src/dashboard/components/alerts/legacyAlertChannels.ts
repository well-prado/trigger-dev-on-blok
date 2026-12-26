// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/legacyAlertChannels.ts.
import type { ProjectAlertType } from "~/data.gen";

export type LegacyAlertChannelRow = {
  id: string;
  name: string;
  channelKind: string;
  enabled: boolean;
  alertTypes: ProjectAlertType[];
  alertTypeLabels: string[];
  environmentNames: string[];
  canWrite?: boolean;
  canDelete?: boolean;
};

export type LegacyAlertType =
  | "TASK_RUN"
  | "TASK_RUN_ATTEMPT"
  | "DEPLOYMENT_FAILURE"
  | "DEPLOYMENT_SUCCESS";

export const LEGACY_ALERT_TYPE_LABEL: Record<LegacyAlertType, string> = {
  TASK_RUN: "Task run failure",
  TASK_RUN_ATTEMPT: "Task attempt failure",
  DEPLOYMENT_FAILURE: "Deployment failure",
  DEPLOYMENT_SUCCESS: "Deployment success",
};

export type LegacyAlertMigration =
  | { kind: "replace"; capabilityKey: "runs.failed" }
  | { kind: "coming-soon" };

export const LEGACY_ALERT_TYPE_MIGRATION: Record<LegacyAlertType, LegacyAlertMigration> = {
  TASK_RUN: { kind: "replace", capabilityKey: "runs.failed" },
  TASK_RUN_ATTEMPT: { kind: "coming-soon" },
  DEPLOYMENT_FAILURE: { kind: "coming-soon" },
  DEPLOYMENT_SUCCESS: { kind: "coming-soon" },
};

export type LegacySubscriptionRow = {
  channelId: string;
  channelName: string;
  channelKind: string;
  alertType: LegacyAlertType;
  alertTypeLabel: string;
  environmentNames: string[];
  enabled: boolean;
  migration: LegacyAlertMigration;
  canWrite?: boolean;
  canDelete?: boolean;
};

export function legacySubscriptions(channels: LegacyAlertChannelRow[]): LegacySubscriptionRow[] {
  const rows = channels.flatMap((channel) =>
    channel.alertTypes.flatMap((alertType) =>
      alertType in LEGACY_ALERT_TYPE_MIGRATION
        ? [
            {
              channelId: channel.id,
              channelName: channel.name,
              channelKind: channel.channelKind,
              alertType: alertType as LegacyAlertType,
              alertTypeLabel: LEGACY_ALERT_TYPE_LABEL[alertType as LegacyAlertType],
              environmentNames: channel.environmentNames,
              enabled: channel.enabled,
              migration: LEGACY_ALERT_TYPE_MIGRATION[alertType as LegacyAlertType],
              canWrite: channel.canWrite,
              canDelete: channel.canDelete,
            },
          ]
        : []
    )
  );
  const rank = (row: LegacySubscriptionRow) => (row.migration.kind === "replace" ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || a.channelName.localeCompare(b.channelName));
}

export const LEGACY_ALERTS_ROUTE_ID =
  "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.legacy";

export function afterReplace(
  legacyRemaining: boolean | undefined,
  alertsPath: string,
  navigate: (path: string) => void,
  revalidate: () => void
) {
  if (legacyRemaining === false) navigate(alertsPath);
  else revalidate();
}
