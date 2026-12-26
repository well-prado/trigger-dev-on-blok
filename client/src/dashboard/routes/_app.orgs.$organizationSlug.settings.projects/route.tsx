// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.settings.projects/route.tsx.
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";
import { ProjectsPage } from "~/routes/_app.orgs.$organizationSlug.settings.projects/ProjectsPage";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Projects");

export default function Page() {
  const { organizationSlug, projects } = useTypedLoaderData<RouteData["organizationSettingsProjects"]>("organizationSettingsProjects");
  return <ProjectsPage organizationSlug={organizationSlug} projects={projects} />;
}
