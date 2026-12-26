// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/securityNotices/SecurityNoticeBanner.tsx.
import { AnimatedOrgBannerBar } from "~/components/billing/AnimatedOrgBannerBar";
import { LinkButton } from "~/components/primitives/Buttons";
import { DateTime } from "~/components/primitives/DateTime";
import type { RouteData } from "~/data.gen";
import { useOptionalEnvironment } from "~/hooks/useEnvironment";
import { useOptionalOrganization } from "~/hooks/useOrganizations";
import { useOptionalProject } from "~/hooks/useProject";
import { useLocation, useRouteLoaderData } from "~/remix";
import { v3SecurityNoticesPath } from "~/utils/pathBuilder";

const environmentRouteId =
  "routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam";

export function SecurityNoticeBanner() {
  const data = useRouteLoaderData<RouteData["environment"]>("environment", environmentRouteId);
  const organization = useOptionalOrganization();
  const project = useOptionalProject();
  const environment = useOptionalEnvironment();
  const location = useLocation();

  const banner = data && "securityNoticeBanner" in data ? data.securityNoticeBanner : null;
  if (!banner || !organization || !project || !environment) return null;

  const path = v3SecurityNoticesPath(organization, project, environment);
  const onNoticePage = location.pathname === path;
  const envCount = banner.openEnvironmentCount;
  const triggerOnly = banner.triggerOnlyKeys;

  return (
    <AnimatedOrgBannerBar
      show
      variant="error"
      action={
        onNoticePage ? undefined : (
          <LinkButton variant="danger/small" leadingIconClassName="px-0" to={path}>
            See what to do
          </LinkButton>
        )
      }
    >
      {triggerOnly && (
        <>
          <span className="font-medium">
            {triggerOnly.count === 1
              ? `A leaked ${triggerOnly.environmentSlug} key can still trigger tasks until`
              : `${triggerOnly.count} leaked keys can still trigger tasks. The first stops at`}{" "}
            <DateTime date={triggerOnly.until} includeSeconds={false} showTooltip={false} />.
          </span>{" "}
        </>
      )}
      {banner.noticeCount === 1
        ? `${banner.title}.`
        : `${banner.openKeyCount} API keys were found in public.`}{" "}
      Action is needed for {envCount} {envCount === 1 ? "environment" : "environments"} in this
      project.
    </AnimatedOrgBannerBar>
  );
}
