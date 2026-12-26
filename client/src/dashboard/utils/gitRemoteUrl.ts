// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/gitRemoteUrl.ts.

/** True for an absolute http or https URL. */
export function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return isHttpProtocol(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isHttpProtocol(protocol: string) {
  return protocol === "https:" || protocol === "http:";
}
