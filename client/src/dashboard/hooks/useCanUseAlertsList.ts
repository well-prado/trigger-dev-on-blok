// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useCanUseAlertsList.ts.
import { useFeatureFlags } from "~/hooks/useFeatureFlags";
import { useFeatures } from "~/hooks/useFeatures";
import { useOptionalUser } from "~/hooks/useUser";
import { computeCanUseAlertsList } from "~/v3/canUseAlertsList";

// Mirrors the server rule: only the user's own admin flag counts, not impersonation.
export function useCanUseAlertsList(): boolean {
  const { alertsConfigured } = useFeatures();
  const featureFlags = useFeatureFlags();
  const isAdmin = Boolean(useOptionalUser()?.admin);
  return computeCanUseAlertsList(featureFlags.alertsEnabled === true, isAdmin, alertsConfigured);
}
