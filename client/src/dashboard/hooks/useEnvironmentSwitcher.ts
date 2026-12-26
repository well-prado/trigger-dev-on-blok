// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useEnvironmentSwitcher.ts.
import type { RuntimeEnvironment } from "~/data.gen";
import { useOptimisticLocation } from "~/hooks/useOptimisticLocation";
import { useMatches } from "~/remix";
import { ENVIRONMENT_MATCH_ID, organizationPortablePage, pageBelowEnvironment, pathForEnvironmentSwitch, portablePageSearch, projectPortablePage } from "~/utils/pageSwitching";
import { organizationPath, v3ProjectPath, type OrgForPath, type ProjectForPath } from "~/utils/pathBuilder";

/**
 * It gives the URLs for the current page for other environments
 * @returns
 */
export function useEnvironmentSwitcher() {
  const location = useOptimisticLocation();
  const environmentPathname = useEnvironmentPathname();

  const urlForEnvironment = (newEnvironment: Pick<RuntimeEnvironment, "id" | "slug">) => {
    return pathForEnvironmentSwitch({
      location,
      environmentPathname,
      environmentSlug: newEnvironment.slug,
    });
  };

  return {
    urlForEnvironment,
  };
}

/**
 * It gives the URLs for the current page in another project or organization. Which environment
 * that page opens in is left to the server, which picks the same one it would without a page.
 */
export function usePageSwitcher() {
  const location = useOptimisticLocation();
  const environmentPathname = useEnvironmentPathname();
  const page = pageBelowEnvironment(location.pathname, environmentPathname);
  const projectSearch = portablePageSearch(projectPortablePage(page));
  const organizationSearch = portablePageSearch(organizationPortablePage(page));

  return {
    urlForProject: (organization: OrgForPath, project: ProjectForPath) =>
      `${v3ProjectPath(organization, project)}${projectSearch}`,
    urlForOrganization: (organization: OrgForPath) =>
      `${organizationPath(organization)}${organizationSearch}`,
  };
}

function useEnvironmentPathname() {
  const matches = useMatches();
  return matches.find((match) => match.id === ENVIRONMENT_MATCH_ID)?.pathname;
}
