// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/usePathName.ts.
import { useLocation, useNavigation } from "~/remix";

export function usePathName(preemptive = true) {
  const navigation = useNavigation();
  const location = useLocation();

  if (!preemptive || navigation.state === "idle" || !navigation.location) {
    return location.pathname;
  }

  return navigation.location.pathname;
}
