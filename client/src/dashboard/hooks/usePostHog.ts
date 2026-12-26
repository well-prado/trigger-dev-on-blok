import type { FirstTouch } from "~/utils/firstTouch";

/** The original counts what people do with PostHog. This server tells nobody. */
export function usePostHog(_apiKey?: string, _uiHost?: string, _logging = false, _debug = false): void {}
const nothing = { capture: (_event: string, _properties?: Record<string, unknown>) => {}, startSessionRecording: () => {} };
export const usePostHogTracking = () => nothing;
export function readPostHogFirstTouch(): FirstTouch {
  return {};
}
