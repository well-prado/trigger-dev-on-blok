// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/useErrorGroupLookup.ts.
import { useEffect, useRef, useState } from "react";
import type { ResolveErrorGroup } from "~/components/alerts/errorGroupOptions";
import type { CreationFlowState } from "~/components/dashboard-agent/alert-creation/CreationFlow";
import { encodeErrorGroupScope } from "~/utils/errorGroupScope";

/** Resolves a typed error id and sets it as the flow's error group scope. */
export function useErrorGroupLookup(
  flow: CreationFlowState,
  resolve: ResolveErrorGroup | undefined
) {
  const [lookupError, setLookupError] = useState<string>();
  const flowRef = useRef(flow);
  // oxlint-disable-next-line react/refs -- Latest-value ref kept in sync during render on purpose.
  flowRef.current = flow;
  const seqRef = useRef(0);
  const { answers } = flow;
  useEffect(() => {
    seqRef.current++;
  }, [answers]);
  useEffect(
    () => () => {
      seqRef.current++;
    },
    []
  );
  const lookup = resolve
    ? (id: string) => {
        setLookupError(undefined);
        const seq = ++seqRef.current;
        void resolve(id).then((group) => {
          if (seq !== seqRef.current) return;
          if (!group) {
            setLookupError(`No error found for ${id}`);
            return;
          }
          flowRef.current.selectChip("scope", "errorGroup");
          flowRef.current.setScopeValue(encodeErrorGroupScope(group));
        });
      }
    : undefined;
  return { lookup, lookupError };
}
