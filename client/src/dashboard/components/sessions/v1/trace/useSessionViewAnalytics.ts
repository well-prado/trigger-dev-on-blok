// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/sessions/v1/trace/useSessionViewAnalytics.ts.
import { useCallback, useLayoutEffect, useRef } from "react";
import { SESSION_VIEW_EVENT, sessionViewEventProperties, sessionViewer, type SessionViewAction, type SessionViewProperties } from "~/components/sessions/v1/trace/sessionViewAnalytics";
import { useIsImpersonating } from "~/hooks/useOrganizations";
import { usePostHogTracking } from "~/hooks/usePostHog";
import { useOptionalUser } from "~/hooks/useUser";

/** Sends session view actions to PostHog with the viewer and, when known, the runs shown. */
export function useSessionViewAnalytics(runsShown?: number) {
  const { capture } = usePostHogTracking();
  const user = useOptionalUser();
  const viewer = sessionViewer(user?.admin, useIsImpersonating());
  // Events fire from handlers and effects: they read the latest props through the ref.
  const shared = useRef({ viewer, runsShown });
  useLayoutEffect(() => {
    shared.current = { viewer, runsShown };
  });

  return useCallback(
    (action: SessionViewAction, extra?: SessionViewProperties) =>
      capture(SESSION_VIEW_EVENT, sessionViewEventProperties(action, shared.current, extra)),
    [capture]
  );
}
