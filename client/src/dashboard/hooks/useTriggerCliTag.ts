// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useTriggerCliTag.ts.
import type { RouteData } from "~/data.gen";
import { useTypedRouteLoaderData } from "~/remix";

export function useTriggerCliTag() {
  const routeMatch = useTypedRouteLoaderData<RouteData["root"]>("root", "root");

  return routeMatch!.triggerCliTag;
}
