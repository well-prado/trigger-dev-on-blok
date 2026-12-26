// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/buildSettings.ts.
import { z } from "zod";

export const BuildSettingsSchema = z.object({
  triggerConfigFilePath: z.string().optional(),
  installCommand: z.string().optional(),
  preBuildCommand: z.string().optional(),
});

export type BuildSettings = z.infer<typeof BuildSettingsSchema>;
