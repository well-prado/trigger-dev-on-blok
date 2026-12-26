// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/runs/v3/IgnoredRunFilters.tsx.
import { parseRunFiltersFromSearchParams, type IgnoredRunFilter } from "~/components/runs/v3/RunFilters";
import { useOptimisticLocation } from "~/hooks/useOptimisticLocation";

export function useIgnoredRunFilters(): IgnoredRunFilter[] {
  const location = useOptimisticLocation();
  return parseRunFiltersFromSearchParams(new URLSearchParams(location.search)).ignored;
}
