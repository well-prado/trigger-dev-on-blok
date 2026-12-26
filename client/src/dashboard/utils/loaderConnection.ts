// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/loaderConnection.ts.

const failedRequests = new Set<symbol>();
const listeners = new Set<() => void>();

export function subscribeToLoaderConnection(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isLoaderDisconnected() {
  return !window.navigator.onLine || failedRequests.size > 0;
}
