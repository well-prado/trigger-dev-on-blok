// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/sessions/v1/trace/useSessionTraceSelection.ts.
import { useCallback, useMemo } from "react";
import { SESSION_RUN_PARAM, SESSION_SPAN_PARAM, isSameSelection, parseSessionTraceSelection, selectionSearchValues, type SessionTraceSelection } from "~/components/sessions/v1/trace/sessionTraceSelection";
import { useSearchParams } from "~/hooks/useSearchParam";
import { useLocation, useNavigation } from "~/remix";

/** The session page's selection, kept in `?run=&span=`. Writes replace the history entry. */
export function useSessionTraceSelection() {
  const { value, replace } = useSearchParams();
  const { pathname } = useLocation();
  const navigation = useNavigation();
  // A delayed write landing while another page loads would put ?run= on it and cancel the move.
  const leavingPage =
    navigation.location !== undefined && navigation.location.pathname !== pathname;
  const run = value(SESSION_RUN_PARAM);
  const span = value(SESSION_SPAN_PARAM);

  const selection = useMemo(() => {
    const params = new URLSearchParams();
    if (run) params.set(SESSION_RUN_PARAM, run);
    if (span) params.set(SESSION_SPAN_PARAM, span);
    return parseSessionTraceSelection(params);
  }, [run, span]);

  const setSelection = useCallback(
    (next: SessionTraceSelection) => {
      if (leavingPage || isSameSelection(selection, next)) return;
      replace(selectionSearchValues(next));
    },
    [selection, replace, leavingPage]
  );

  return { selection, setSelection };
}
