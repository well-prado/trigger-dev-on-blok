// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/hooks/useLoaderDisconnected.ts.
import { useSyncExternalStore } from "react";
import { isLoaderDisconnected, subscribeToLoaderConnection } from "~/utils/loaderConnection";

export function useLoaderDisconnected() {
  return useSyncExternalStore(subscribeToLoaderConnection, isLoaderDisconnected, () => false);
}
