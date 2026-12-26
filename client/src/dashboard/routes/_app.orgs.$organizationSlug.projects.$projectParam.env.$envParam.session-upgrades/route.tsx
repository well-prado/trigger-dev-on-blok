// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.session-upgrades/route.tsx.
import { SessionUpgradesPage } from "~/components/deployments/SessionUpgradesPage";
import type { RouteData } from "~/data.gen";
import { useTypedLoaderData } from "~/remix";
import { pageMeta } from "~/utils/pageTitle";

export const meta = pageMeta("Session upgrades");

export default function Page() {
  const data = useTypedLoaderData<RouteData["sessionUpgrades"]>("sessionUpgrades");
  return <SessionUpgradesPage data={data} />;
}
