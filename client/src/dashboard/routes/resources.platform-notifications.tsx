// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/routes/resources.platform-notifications.tsx.
import { useEffect, useRef } from "react";
import { useLatest } from "react-use";
import type { RouteData } from "~/data.gen";
import { useInterval } from "~/hooks/useInterval";
import { useFetcher } from "~/remix";

const POLL_INTERVAL_MS = 60000; // 1 minute

export function usePlatformNotifications(organizationId: string, projectId: string) {
  const fetcher = useFetcher<RouteData["resourcesPlatformNotifications"]>("resourcesPlatformNotifications");
  const { load, state } = fetcher;
  const stateRef = useLatest(state);
  const lastLoadedUrl = useRef<string | null>(null);
  const url = `/resources/platform-notifications?organizationId=${encodeURIComponent(organizationId)}&projectId=${encodeURIComponent(projectId)}`;

  useEffect(() => {
    if (lastLoadedUrl.current !== url && state === "idle") {
      lastLoadedUrl.current = url;
      load(url);
    }
  }, [load, state, url]);

  useInterval({
    interval: POLL_INTERVAL_MS,
    onLoad: false,
    callback: () => {
      if (stateRef.current === "idle") {
        load(url);
      }
    },
  });

  return {
    notifications: fetcher.data?.notifications ?? [],
    unreadCount: fetcher.data?.unreadCount ?? 0,
    isLoading: fetcher.state !== "idle",
  };
}
