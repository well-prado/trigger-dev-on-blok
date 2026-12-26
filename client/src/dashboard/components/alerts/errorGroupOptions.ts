// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/components/alerts/errorGroupOptions.ts.
export type ErrorGroupOption = {
  fingerprint: string;
  taskIdentifier: string;
  label: string;
};

export type ResolveErrorGroup = (id: string) => Promise<ErrorGroupOption | undefined>;

/** Looks up one error group by `error_…` id or fingerprint through the error-groups route. */
export function errorGroupResolver(groupsUrl: string): ResolveErrorGroup {
  return async (id) => {
    try {
      const res = await fetch(`${groupsUrl}?id=${encodeURIComponent(id.trim())}`);
      if (!res.ok) return undefined;
      const data = (await res.json()) as { groups?: ErrorGroupOption[] };
      return data.groups?.[0];
    } catch {
      return undefined;
    }
  };
}
