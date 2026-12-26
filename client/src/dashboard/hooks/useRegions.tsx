// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useRegions.tsx.
import type { RouteData } from "~/data.gen";
import { organizationMatchId } from "~/hooks/useOrganizations";
import { useTypedMatchesData } from "~/hooks/useTypedMatchData";
import type { UIMatch, UseDataFunctionReturn } from "~/remix";

export type MatchedRegion = UseDataFunctionReturn<RouteData["organization"]>["regions"][number];

export function useRegions(matches?: UIMatch[]): MatchedRegion[] {
  const routeMatch = useTypedMatchesData<RouteData["organization"]>({
    id: organizationMatchId,
    matches,
  });

  return routeMatch?.regions ?? [];
}
