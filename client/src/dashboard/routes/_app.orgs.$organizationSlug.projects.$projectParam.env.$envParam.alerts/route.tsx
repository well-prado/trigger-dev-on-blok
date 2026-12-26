// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts/route.tsx.
import { useEffect, useRef } from "react";
import { DocsHeaderButton } from "~/components/DocsPanel";
import { AlertsList, type AlertsListDeferred } from "~/components/alerts/AlertsList";
import { LegacyAlertChannelsPage } from "~/components/alerts/LegacyAlertChannelsPage";
import { LegacyAlertsBanner } from "~/components/alerts/LegacyAlertsBanner";
import { ManualAlertCreationDock } from "~/components/alerts/ManualAlertCreation";
import type { QueryAlertPrefill } from "~/components/alerts/queryAlertLink";
import { WhenAgentUnavailable } from "~/components/dashboard-agent/WhenAgentUnavailable";
import { asArea, stripCreateSearchParams, type DraftPrefillParams } from "~/components/dashboard-agent/alert-creation/flow-state";
import { useDashboardAgent } from "~/components/dashboard-agent/dashboardAgentLauncher";
import { createAlertPrompt } from "~/components/dashboard-agent/investigate-prompts";
import { environmentFullTitle } from "~/components/environments/EnvironmentLabel";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import type { AlertChannelListPresenterRecord } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import type { AlertListRow, AlertStateBucket } from "~/presenters/v3/alertListRow";
import { Outlet, useLoaderData, useNavigate, useSearchParams } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3AlertCreatePath, v3AlertPath, v3ProjectAlertChannelsPath, v3ProjectLegacyAlertsPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Alerts");

type NewLoaderData = {
  mode: "new";
  alerts: AlertListRow[];
  stateBuckets: Promise<Record<string, AlertStateBucket[]>>;
  channelIssueIds: Promise<string[]>;
  page: number;
  totalPages: number;
  truncated: boolean;
  hasLegacyAlerts: boolean;
  hasMigratableLegacyAlerts: boolean;
  canWrite: boolean;
  agentAvailable: boolean;
  queryAlert: QueryAlertPrefill | null;
};

const QUERY_CREATE_PARAMS = ["source", "q", "qperiod", "mode", "measure"];

function stripCreateParams(params: URLSearchParams): URLSearchParams {
  const next = stripCreateSearchParams(params);
  if (params.get("source") === "query") for (const key of QUERY_CREATE_PARAMS) next.delete(key);
  return next;
}

type LegacyLoaderData = {
  mode: "legacy";
  alertChannels: AlertChannelListPresenterRecord[];
  limits: { used: number; limit: number };
  canWrite: boolean;
};

type LoaderData = NewLoaderData | LegacyLoaderData;

export default function Page() {
  const data = useLoaderData("alerts") as unknown as LoaderData;

  if (data.mode === "new") {
    return (
      <NewAlertsPage
        alerts={data.alerts}
        deferred={{ stateBuckets: data.stateBuckets, channelIssueIds: data.channelIssueIds }}
        hasMigratableLegacyAlerts={data.hasMigratableLegacyAlerts}
        page={data.page}
        totalPages={data.totalPages}
        truncated={data.truncated}
        hasLegacyAlerts={data.hasLegacyAlerts}
        canWrite={data.canWrite}
        agentAvailable={data.agentAvailable}
        queryAlert={data.queryAlert}
      />
    );
  }

  return <LegacyAlertChannelsPage alertChannels={data.alertChannels} limits={data.limits} />;
}

function NewAlertsPage({
  alerts,
  deferred,
  hasMigratableLegacyAlerts,
  page,
  totalPages,
  truncated,
  hasLegacyAlerts,
  canWrite,
  agentAvailable,
  queryAlert,
}: {
  alerts: NewLoaderData["alerts"];
  deferred: AlertsListDeferred;
  hasMigratableLegacyAlerts: boolean;
  page: number;
  totalPages: number;
  truncated: boolean;
  hasLegacyAlerts: boolean;
  canWrite: boolean;
  agentAvailable: boolean;
  queryAlert: QueryAlertPrefill | null;
}) {
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const agent = useDashboardAgent();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryCreate = searchParams.get("create") === "1" && searchParams.get("source") === "query";
  const wantCreate = searchParams.get("create") === "1" && !queryCreate;
  const listQuery = searchParams.toString();
  const pendingCreateRef = useRef<{
    area?: DraftPrefillParams["area"];
    capability?: string;
    scope?: string;
    scopeValue?: string;
  } | null>(
    wantCreate
      ? {
          area: asArea(searchParams.get("area") ?? undefined),
          capability: searchParams.get("capability") ?? undefined,
          scope: searchParams.get("scope") ?? undefined,
          scopeValue: searchParams.get("scopeValue") ?? undefined,
        }
      : null
  );
  useEffect(() => {
    if (wantCreate && !pendingCreateRef.current) {
      pendingCreateRef.current = {
        area: asArea(searchParams.get("area") ?? undefined),
        capability: searchParams.get("capability") ?? undefined,
        scope: searchParams.get("scope") ?? undefined,
        scopeValue: searchParams.get("scopeValue") ?? undefined,
      };
    }
  }, [wantCreate, searchParams]);

  useEffect(() => {
    const pending = pendingCreateRef.current;
    if (!pending || !agent) return;
    pendingCreateRef.current = null;
    agent.openCreateAlert(pending);
    setSearchParams((prev) => stripCreateSearchParams(prev), { replace: true });
  }, [agent, setSearchParams]);

  const manualCreate = (wantCreate && !agentAvailable && !agent) || queryCreate;
  const alertPath = (alertId: string) => v3AlertPath(organization, project, environment, alertId);

  return (
    <ManualAlertCreationDock
      open={manualCreate}
      queryPrefill={queryCreate ? (queryAlert ?? undefined) : undefined}
      prefill={{
        area: asArea(searchParams.get("area") ?? undefined),
        capability: searchParams.get("capability") ?? undefined,
        scope: searchParams.get("scope") ?? undefined,
        scopeValue: searchParams.get("scopeValue") ?? undefined,
      }}
      alertDetailPath={alertPath}
      onCreated={(alertId) =>
        alertId
          ? navigate(alertPath(alertId))
          : setSearchParams((prev) => stripCreateParams(prev), { replace: true })
      }
      onClose={() => setSearchParams((prev) => stripCreateParams(prev), { replace: true })}
    >
      <PageContainer>
        <NavBar>
          <PageTitle title="Alerts" />
          <PageAccessories>
            <WhenAgentUnavailable>
              <DocsHeaderButton path="v3/troubleshooting-alerts">Alerts docs</DocsHeaderButton>
            </WhenAgentUnavailable>
          </PageAccessories>
        </NavBar>
        <div className="grid grid-rows-[auto_1fr] overflow-hidden">
          <LegacyAlertsBanner show={hasMigratableLegacyAlerts} />
          <PageBody scrollable={false}>
            <AlertsList
              alerts={alerts}
              deferred={deferred}
              newAlertPath={v3AlertCreatePath(organization, project, environment)}
              newAlertPrompt={createAlertPrompt(environmentFullTitle(environment))}
              alertPath={alertPath}
              canWrite={canWrite}
              hasLegacyAlerts={hasLegacyAlerts}
              channelsTo={`${v3ProjectAlertChannelsPath(organization, project, environment)}${
                listQuery ? `?${listQuery}` : ""
              }`}
              legacyTo={v3ProjectLegacyAlertsPath(organization, project, environment)}
              page={page}
              totalPages={totalPages}
              truncated={truncated}
            />
            <Outlet />
          </PageBody>
        </div>
      </PageContainer>
    </ManualAlertCreationDock>
  );
}
