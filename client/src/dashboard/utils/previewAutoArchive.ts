// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/utils/previewAutoArchive.ts.
import { isValidGitBranchName } from "@trigger.dev/core/v3/utils/gitBranch";
import { z } from "zod";

export const PreviewAutoArchivePolicy = z.object({
  days: z.number().int().min(1).max(365).nullable(),
  excludedBranches: z
    .array(z.string().max(255).refine(isValidGitBranchName, "Invalid branch name"))
    .max(100)
    .transform((names) => [...new Set(names)]),
});
