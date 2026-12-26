import { AnimatedOrgBannerBar } from "~/components/billing/AnimatedOrgBannerBar";
import { environmentFullTitle } from "~/components/environments/EnvironmentLabel";
import { LinkButton } from "~/components/primitives/Buttons";
import { useOptionalEnvironment } from "~/hooks/useEnvironment";
import { useOptionalOrganization } from "~/hooks/useOrganizations";
import { useOptionalProject } from "~/hooks/useProject";
import { useLocation } from "~/remix";
import { concurrencyPath } from "~/utils/pathBuilder";

/** Says over the page that its environment takes no runs. The original's other banners are about paying for its cloud. */
export function OrgBanner() {
  const organization = useOptionalOrganization();
  const project = useOptionalProject();
  const environment = useOptionalEnvironment();
  const { pathname } = useLocation();
  if (!organization || !project || !environment) return null;
  if (environment.archivedAt)
    return (
      <AnimatedOrgBannerBar show variant="warning">
        "{environment.branchName}" branch is archived and is read-only. No new runs will be dequeued or executed.
      </AnimatedOrgBannerBar>
    );
  const queues = concurrencyPath(organization, project, environment);
  return (
    <AnimatedOrgBannerBar
      show={environment.paused}
      variant="warning"
      action={pathname === queues ? undefined : <LinkButton variant="tertiary/small" to={queues}>Manage</LinkButton>}
    >
      {environmentFullTitle(environment)} environment paused. No new runs will be dequeued and executed.
    </AnimatedOrgBannerBar>
  );
}
