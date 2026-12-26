// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.schedules.$scheduleParam/route.tsx.
import { LinkButton } from "~/components/primitives/Buttons";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useLocation } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";
import { v3EnvironmentPath } from "~/utils/pathBuilder";

export const meta = pageMeta(({ params }) => [params.scheduleParam ?? "Schedule", "Schedules"]);

export default function Page() {
  const location = useLocation();
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-background-bright p-6">
      <p className="text-sm text-text-bright">Schedule not found.</p>
      <LinkButton
        to={`${v3EnvironmentPath(organization, project, environment)}${location.search}`}
        variant="secondary/small"
      >
        Back to tasks
      </LinkButton>
    </div>
  );
}
