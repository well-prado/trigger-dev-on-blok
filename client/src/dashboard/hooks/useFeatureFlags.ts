// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useFeatureFlags.ts.
import { useOptionalOrganization, type MatchedOrganization } from "~/hooks/useOrganizations";
import type { UIMatch } from "~/remix";

/**
 * Hook to access organization-level feature flags.
 * Returns the feature flags from the current organization, or an empty object if no organization is found.
 */
export function useFeatureFlags(matches?: UIMatch[]): Partial<MatchedOrganization["featureFlags"]> {
  const org = useOptionalOrganization(matches);
  return org?.featureFlags ?? {};
}
