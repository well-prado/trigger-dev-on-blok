// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/valueKind.ts.
type Visibility = "readable" | "secret";
export type ValueKind = Visibility | "proxy";

type ValueSelection = {
  visibility: Visibility;
  vault: boolean;
  secretTouched: boolean;
};

export function selectValueKind(state: ValueSelection, kind: ValueKind): ValueSelection {
  if (kind === "proxy") return { ...state, vault: true };
  return {
    visibility: kind,
    vault: false,
    secretTouched: state.secretTouched || state.visibility !== kind,
  };
}
