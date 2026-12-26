// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useShowSelfServe.ts.
import type { RouteData } from "~/data.gen";
import { useTypedMatchesData } from "~/hooks/useTypedMatchData";

function useSubscription() {
  const data = useTypedMatchesData<RouteData["organization"]>({ id: "routes/_app.orgs.$organizationSlug" });
  return data?.currentPlan?.v3Subscription;
}

/** Whether the org should see self-serve billing UI (plan picker, Stripe checkout, upgrades). */
export function useShowSelfServe(): boolean {
  return useSubscription()?.showSelfServe ?? true;
}

/** Whether the org may buy add-ons itself. A custom plan can turn this off. */
export function useCanManageAddOns(): boolean {
  const subscription = useSubscription();
  return (subscription?.showSelfServe ?? true) && subscription?.canManageAddOns !== false;
}

/** Whether the org may change its plan itself. A custom plan can turn this off. */
export function useCanChangePlan(): boolean {
  const subscription = useSubscription();
  return (subscription?.showSelfServe ?? true) && subscription?.canChangePlan !== false;
}
