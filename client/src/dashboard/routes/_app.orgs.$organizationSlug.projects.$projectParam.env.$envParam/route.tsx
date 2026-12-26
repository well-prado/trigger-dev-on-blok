// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam/route.tsx.
import { DocsPanel } from "~/components/DocsPanel";
import { DashboardAgent } from "~/components/dashboard-agent/DashboardAgent";
import type { RouteData } from "~/data.gen";
import { Outlet, useLoaderData, type ShouldRevalidateFunction } from "~/remix";
import { onlyDetailTabChanged } from "~/utils/detailTabRevalidation";

// A detail page tab switch: this loader doesn't read `?tab=`.
export const shouldRevalidate: ShouldRevalidateFunction = (args) =>
  onlyDetailTabChanged(args) ? false : args.defaultShouldRevalidate;

export default function Page() {
  const {
    hasDashboardAgentAccess,
    promotedDashboardAgentPrompt,
    dashboardAgentUnreadWork,
    docsOrigin,
  } = useLoaderData<RouteData["environment"]>("environment");
  return (
    <DocsPanel docsOrigin={docsOrigin}>
      <DashboardAgent
        hasAccess={hasDashboardAgentAccess}
        promotedPrompt={promotedDashboardAgentPrompt ?? undefined}
        initialUnreadWork={dashboardAgentUnreadWork}
      >
        <Outlet />
      </DashboardAgent>
    </DocsPanel>
  );
}
