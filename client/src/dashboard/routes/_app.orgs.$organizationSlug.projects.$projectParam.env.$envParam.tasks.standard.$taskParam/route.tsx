// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.tasks.standard.$taskParam/route.tsx.
import { PageBody, PageContainer } from "~/components/layout/AppLayout";
import { NavBar } from "~/components/primitives/PageHeader";
import { DetailPageTitle } from "~/components/primitives/detail/DetailPage";
import { TaskDetailView } from "~/components/tasks/TaskDetailView";
import type { RouteData } from "~/data.gen";
import { useEnvironment } from "~/hooks/useEnvironment";
import { useOrganization } from "~/hooks/useOrganizations";
import { useProject } from "~/hooks/useProject";
import { useTypedLoaderData, type ShouldRevalidateFunction } from "~/remix";
import { onlyDetailTabChanged } from "~/utils/detailTabRevalidation";
import { pageMeta } from "~/utils/pageTitle";
import { v3EnvironmentPath } from "~/utils/pathBuilder";

export const meta = pageMeta<RouteData["tasksStandardTaskParam"]>(({ data, params }) => [
  data?.task?.slug ?? params.taskParam ?? "Task",
  "Tasks",
]);

/** Every tab's data is already loaded: switching tabs doesn't run the loader again. */
export const shouldRevalidate: ShouldRevalidateFunction = (args) =>
  onlyDetailTabChanged(args) ? false : args.defaultShouldRevalidate;

export default function Page() {
  const data = useTypedLoaderData<RouteData["tasksStandardTaskParam"]>("tasksStandardTaskParam");
  const organization = useOrganization();
  const project = useProject();
  const environment = useEnvironment();

  return (
    <PageContainer>
      <NavBar>
        <DetailPageTitle
          title={data.task.slug}
          backButton={{ to: v3EnvironmentPath(organization, project, environment), text: "Tasks" }}
        />
      </NavBar>
      <PageBody scrollable={false}>
        <TaskDetailView data={data} />
      </PageBody>
    </PageContainer>
  );
}
