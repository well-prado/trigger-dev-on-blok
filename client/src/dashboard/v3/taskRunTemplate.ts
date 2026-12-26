// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/taskRunTemplate.ts.
import { z } from "zod";
import { TestTaskData } from "~/v3/testTask";

export const RunTemplateData = TestTaskData.and(
  z.object({
    label: z.string().max(42, "Labels can be at most 42 characters long"),
  })
);

export type RunTemplateData = z.infer<typeof RunTemplateData>;

export const DeleteTaskRunTemplateData = z.object({
  templateId: z.string(),
});
