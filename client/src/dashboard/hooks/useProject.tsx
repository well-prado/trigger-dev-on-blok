// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useProject.tsx.
import invariant from "tiny-invariant";
import type { RouteData } from "~/data.gen";
import { organizationMatchId } from "~/hooks/useOrganizations";
import { useTypedMatchesData } from "~/hooks/useTypedMatchData";
import type { UIMatch, UseDataFunctionReturn } from "~/remix";

export type MatchedProject = UseDataFunctionReturn<RouteData["organization"]>["project"];

export function useOptionalProject(matches?: UIMatch[]) {
  const routeMatch = useTypedMatchesData<RouteData["organization"]>({
    id: organizationMatchId,
    matches,
  });

  return routeMatch?.project;
}

export function useProject(matches?: UIMatch[]) {
  const project = useOptionalProject(matches);
  invariant(project, "Project must be defined");
  return project;
}
