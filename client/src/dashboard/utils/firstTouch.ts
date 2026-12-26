// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/firstTouch.ts.
import { z } from "zod";

// How a user first reached us (first-touch UTMs, referrer and landing page), as stored by PostHog.
export const FirstTouchSchema = z.object({
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  referrer: z.string().optional(),
  landingPage: z.string().optional(),
});
export type FirstTouch = z.infer<typeof FirstTouchSchema>;
