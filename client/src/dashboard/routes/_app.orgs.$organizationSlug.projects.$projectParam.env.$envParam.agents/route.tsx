// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/_app.orgs.$organizationSlug.projects.$projectParam.env.$envParam.agents/route.tsx.
import { Outlet } from "~/remix";

// No PageContainer — the child pages render their own; nesting two collapses the inner one's height.
export default function Page() {
  return <Outlet />;
}
