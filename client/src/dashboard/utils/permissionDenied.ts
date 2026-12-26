// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/permissionDenied.ts.

// Marker on the thrown 403 body so the error boundary can tell a
// permission denial apart from any other route error.
const PERMISSION_DENIED_MARKER = "rbac-permission-denied";

const DEFAULT_PERMISSION_DENIED_MESSAGE = "You don't have permission to access this page.";

/** Returns the message when `data` is a permission-denied payload, else null. */
export function permissionDeniedMessage(data: unknown): string | null {
  if (
    data &&
    typeof data === "object" &&
    (data as Record<string, unknown>)[PERMISSION_DENIED_MARKER]
  ) {
    const message = (data as Record<string, unknown>).message;
    return typeof message === "string" ? message : DEFAULT_PERMISSION_DENIED_MESSAGE;
  }
  return null;
}
