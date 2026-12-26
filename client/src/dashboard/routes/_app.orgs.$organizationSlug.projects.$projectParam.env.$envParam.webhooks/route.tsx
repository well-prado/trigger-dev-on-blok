// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.webhooks/route.tsx.
import { Outlet } from "~/remix";

export default function Page() {
  return <Outlet />;
}
