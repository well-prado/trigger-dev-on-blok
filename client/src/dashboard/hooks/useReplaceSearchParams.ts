// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useReplaceSearchParams.ts.
import { useCallback } from "react";
import { useSearchParams } from "~/remix";

type NavigateOptions = {
  replace?: boolean;
  preventScrollReset?: boolean;
};

export function useReplaceSearchParams() {
  const [searchParams, setSearchParams] = useSearchParams();

  const replaceSearchParam = useCallback(
    (key: string, value?: string, navigateOpts?: NavigateOptions) => {
      setSearchParams((s) => {
        if (value) {
          s.set(key, value);
        } else {
          s.delete(key);
        }
        return s;
      }, navigateOpts);
    },
    [setSearchParams]
  );

  return { searchParams, setSearchParams, replaceSearchParam };
}
