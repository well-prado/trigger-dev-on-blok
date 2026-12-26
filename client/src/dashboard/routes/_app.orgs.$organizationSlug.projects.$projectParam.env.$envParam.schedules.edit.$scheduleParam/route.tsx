// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.schedules.edit.$scheduleParam/route.tsx.
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";
import { UpsertScheduleForm } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.env.$envParam.schedules.new/route";
import { skipRevalidationAfterCronGeneration } from "~/routes/resources.orgs.$organizationSlug.projects.$projectParam.schedules.new.natural-language";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Edit schedule");

export const shouldRevalidate = skipRevalidationAfterCronGeneration;

export default function Page() {
  const { schedule, possibleTasks, possibleEnvironments, possibleTimezones, showGenerateField } =
    useTypedLoaderData<RouteData["schedulesEditScheduleParam"]>("schedulesEditScheduleParam");

  return (
    <UpsertScheduleForm
      schedule={schedule}
      possibleTasks={possibleTasks}
      possibleEnvironments={possibleEnvironments}
      possibleTimezones={possibleTimezones}
      showGenerateField={showGenerateField}
    />
  );
}
