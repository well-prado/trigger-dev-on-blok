// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.settings/route.tsx.
import { AdminDebugTooltip } from "~/components/admin/debugTooltip";
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { CopyableText } from "~/components/primitives/CopyableText";
import { NavBar, PageAccessories, PageTitle } from "~/components/primitives/PageHeader";
import * as Property from "~/components/primitives/PropertyTable";
import { useProject } from "~/hooks/useProject";
import { Outlet, useMatches } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Project settings");

const DEFAULT_PAGE_TITLE = "Project settings";

function usePageTitle() {
  const matches = useMatches();
  if (matches.at(-1)?.id.endsWith(".settings.integrations")) return "Integrations";
  for (let i = matches.length - 1; i >= 0; i--) {
    const pageTitle = (matches[i].handle as { pageTitle?: string } | undefined)?.pageTitle;
    if (pageTitle) return pageTitle;
  }
  return DEFAULT_PAGE_TITLE;
}

export default function SettingsLayout() {
  const project = useProject();
  const pageTitle = usePageTitle();

  return (
    <PageContainer>
      <NavBar>
        <PageTitle title={pageTitle} />

        <PageAccessories>
          <AdminDebugTooltip>
            <Property.Table>
              <Property.Item>
                <Property.Label>ID</Property.Label>
                <Property.Value>
                  <CopyableText value={project.id} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
              <Property.Item>
                <Property.Label>Org ID</Property.Label>
                <Property.Value>
                  <CopyableText value={project.organizationId} asChild hideTooltip />
                </Property.Value>
              </Property.Item>
            </Property.Table>
          </AdminDebugTooltip>
        </PageAccessories>
      </NavBar>

      <PageBody>
        <Outlet />
      </PageBody>
    </PageContainer>
  );
}
