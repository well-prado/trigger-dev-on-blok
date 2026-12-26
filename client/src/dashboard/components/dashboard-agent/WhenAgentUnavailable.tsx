// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/dashboard-agent/WhenAgentUnavailable.tsx.
import { useDashboardAgent } from "~/components/dashboard-agent/dashboardAgentLauncher";

export function WhenAgentUnavailable({ children }: { children: React.ReactNode }) {
  const agent = useDashboardAgent();
  if (agent) {
    return null;
  }

  return children;
}
