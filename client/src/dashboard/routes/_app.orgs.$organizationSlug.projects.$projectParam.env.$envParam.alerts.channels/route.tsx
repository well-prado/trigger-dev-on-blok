// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.alerts.channels/route.tsx.
import { AlertChannelsDialog, type AlertChannelsData } from "~/components/alerts/AlertChannelsDialog";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useHydrated, useLoaderData, useLocation, useNavigate } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3ProjectAlertsPath } from "~/utils/pathBuilder";

export const meta = pageMeta("Alert channels");

export default function Page() {
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const navigate = useNavigate();
  const { search } = useLocation();
  const data = useLoaderData<AlertChannelsData>("alertsChannels");
  const hydrated = useHydrated();
  return (
    <AlertChannelsDialog
      open={hydrated}
      data={data}
      onClose={() =>
        navigate(`${v3ProjectAlertsPath(organization, project, environment)}${search}`, {
          replace: true,
        })
      }
    />
  );
}
