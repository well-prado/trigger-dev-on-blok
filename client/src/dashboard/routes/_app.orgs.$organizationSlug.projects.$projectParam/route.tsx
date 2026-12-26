// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam/route.tsx.
import { DevPresenceProvider } from "~/components/DevPresence";
import { MainBody } from "~/components/layout/AppLayout";
import { SideMenu } from "~/components/navigation/SideMenu";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useIsImpersonating, useOrganization, useOrganizations } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useUser } from "~/hooks/useUser";
import { Outlet } from "~/remix";

export default function Project() {
  const organizations = useOrganizations();
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();
  const user = useUser();
  const isImpersonating = useIsImpersonating();

  return (
    <div className="grid grid-cols-[auto_1fr] overflow-hidden">
      <DevPresenceProvider enabled={environment.type === "DEVELOPMENT"}>
        <SideMenu
          user={{ ...user, isImpersonating }}
          project={project}
          environment={environment}
          organization={organization}
          organizations={organizations}
        />
        <MainBody>
          <Outlet />
        </MainBody>
      </DevPresenceProvider>
    </div>
  );
}
