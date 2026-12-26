// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useEnvironment.tsx.
import invariant from "tiny-invariant";
import type { RouteData } from "~/data.gen";
import { organizationMatchId } from "~/hooks/useOrganizations";
import { useTypedMatchesData } from "~/hooks/useTypedMatchData";
import type { UIMatch, UseDataFunctionReturn } from "~/remix";

export type MatchedEnvironment = UseDataFunctionReturn<RouteData["organization"]>["environment"];

export function useOptionalEnvironment(matches?: UIMatch[]) {
  const routeMatch = useTypedMatchesData<RouteData["organization"]>({
    id: organizationMatchId,
    matches,
  });

  return routeMatch?.environment;
}

export function useEnvironment(matches?: UIMatch[]) {
  const environment = useOptionalEnvironment(matches);
  invariant(environment, "Environment must be defined");
  return environment;
}
