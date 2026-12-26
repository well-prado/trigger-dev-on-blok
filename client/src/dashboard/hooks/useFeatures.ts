// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useFeatures.ts.
import type { RouteData, TriggerFeatures } from "~/data.gen";
import { useTypedRouteLoaderData } from "~/remix";

export function useFeatures(): TriggerFeatures {
  const routeMatch = useTypedRouteLoaderData<RouteData["root"]>("root", "root");

  return (
    routeMatch?.features ?? {
      isManagedCloud: false,
      hasPrivateConnections: false,
      webhooksEnabled: false,
      logsAvailable: false,
      isMcpServerEnabled: false,
      queueMetricsQueryTables: false,
      queueMetricsEnabled: true,
      alertsConfigured: false,
    }
  );
}
