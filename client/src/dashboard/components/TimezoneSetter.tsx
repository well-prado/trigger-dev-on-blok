// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/TimezoneSetter.tsx.
import { useEffect, useRef } from "react";
import type { RouteData } from "~/data.gen";
import { useFetcher, useTypedLoaderData } from "~/remix";
import { TIMEZONE_ACTION_PATH } from "~/utils/flashedErrorRevalidation";

export function TimezoneSetter() {
  const { timezone: storedTimezone } = useTypedLoaderData<RouteData["root"]>("root");
  const fetcher = useFetcher();
  const hasSetTimezone = useRef(false);

  useEffect(() => {
    if (hasSetTimezone.current) return;

    const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    if (browserTimezone && browserTimezone !== storedTimezone) {
      hasSetTimezone.current = true;
      fetcher.submit(
        { timezone: browserTimezone },
        {
          method: "POST",
          action: TIMEZONE_ACTION_PATH,
          encType: "application/json",
        }
      );
    }
  }, [storedTimezone, fetcher]);

  return null;
}
