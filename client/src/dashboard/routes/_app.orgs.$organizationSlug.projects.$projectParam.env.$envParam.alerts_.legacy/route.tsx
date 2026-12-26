// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts_.legacy/route.tsx.
import { useState } from "react";
import { LegacyAlertsSection } from "~/components/alerts/LegacyAlertsSection";
import { ManualAlertCreationDock } from "~/components/alerts/ManualAlertCreation";
import { afterReplace, type LegacyAlertChannelRow } from "~/components/alerts/legacyAlertChannels";
import { replacePrefill, type DraftPrefillParams } from "~/components/dashboard-agent/alert-creation/flow-state";
import { useDashboardAgent } from "~/components/dashboard-agent/dashboardAgentLauncher";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { NavBar, PageTitle } from "~/components/primitives/PageHeader";
import type { ReplaceEnvironment } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useFetcher, useLoaderData, useNavigate, useRevalidator } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3AlertPath, v3ProjectAlertsPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Legacy alerts");

export default function Page() {
  const { legacyChannels, canWrite, canDelete, replaceEnvironments } =
    useLoaderData("alertsLegacy") as unknown as {
      legacyChannels: LegacyAlertChannelRow[];
      canWrite: boolean;
      canDelete: boolean;
      replaceEnvironments: Record<string, ReplaceEnvironment[]>;
    };
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const fetcher = useFetcher();
  const agent = useDashboardAgent();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [manualReplace, setManualReplace] = useState<DraftPrefillParams | null>(null);
  const alertsPath = v3ProjectAlertsPath(organization, project, environment);

  return (
    <ManualAlertCreationDock
      open={!agent && manualReplace !== null}
      prefill={manualReplace ?? {}}
      alertDetailPath={(alertId) => v3AlertPath(organization, project, environment, alertId)}
      onCreated={() => setManualReplace(null)}
      onReplaced={({ legacyRemaining }) => {
        setManualReplace(null);
        afterReplace(legacyRemaining, alertsPath, navigate, () => revalidator.revalidate());
      }}
      onClose={() => setManualReplace(null)}
    >
      <PageContainer>
        <NavBar>
          <PageTitle
            title="Legacy alerts"
            backButton={{
              to: alertsPath,
              text: "Alerts",
            }}
          />
        </NavBar>
        <PageBody scrollable={legacyChannels.length > 0}>
          <LegacyAlertsSection
            channels={legacyChannels}
            canWrite={canWrite}
            canDelete={canDelete}
            replacing={fetcher.state !== "idle"}
            manualReplace={!agent}
            onDelete={(row) =>
              fetcher.submit(
                { intent: "deleteLegacyAlert", channelId: row.channelId, alertType: row.alertType },
                { method: "post" }
              )
            }
            onReplace={(row) => {
              const prefill = replacePrefill(row, replaceEnvironments[row.channelId] ?? []);
              if (agent) agent.openCreateAlert(prefill);
              else setManualReplace(prefill);
            }}
          />
        </PageBody>
      </PageContainer>
    </ManualAlertCreationDock>
  );
}
