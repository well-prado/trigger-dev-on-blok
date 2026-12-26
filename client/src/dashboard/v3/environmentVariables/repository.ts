// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/repository.ts.
import { z } from "zod";

export const EnvironmentVariableKey = z
  .string()
  .nonempty("Key is required")
  .regex(/^\w+$/, "Keys can only use alphanumeric characters and underscores");

const EnvironmentVariableUpdaterSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("user"),
    userId: z.string(),
  }),
  z.object({
    type: z.literal("integration"),
    integration: z.string(),
  }),
]);

export const DeleteEnvironmentVariableValue = z.object({
  id: z.string(),
  environmentId: z.string(),
});
export type DeleteEnvironmentVariableValue = z.infer<typeof DeleteEnvironmentVariableValue>;

/** The most values one batch delete takes. */
export const DELETE_ENVIRONMENT_VARIABLE_VALUES_LIMIT = 100;

export const DeleteEnvironmentVariableValues = z
  .array(DeleteEnvironmentVariableValue)
  .min(1, "Select at least one value to delete.")
  .max(
    DELETE_ENVIRONMENT_VARIABLE_VALUES_LIMIT,
    `At most ${DELETE_ENVIRONMENT_VARIABLE_VALUES_LIMIT} values can be deleted at once.`
  );

export const SetAvailabilityValues = z
  .array(DeleteEnvironmentVariableValue)
  .min(1, "Select at least one value.")
  .max(
    DELETE_ENVIRONMENT_VARIABLE_VALUES_LIMIT,
    `At most ${DELETE_ENVIRONMENT_VARIABLE_VALUES_LIMIT} values can be changed at once.`
  );

/** The most values one copy takes. */
export const COPY_ENVIRONMENT_VARIABLE_VALUES_LIMIT = 100;

// Forms preserve explicit empty strings through their custom coercion.
// A missing field is still invalid.
export const EnvironmentVariableValue = z.string();

export const EditEnvironmentVariableValue = z.object({
  id: z.string(),
  environmentId: z.string(),
  value: EnvironmentVariableValue,
  setEmptyValue: z.literal("true").optional(),
  lastUpdatedBy: EnvironmentVariableUpdaterSchema.optional(),
});
export type EditEnvironmentVariableValue = z.infer<typeof EditEnvironmentVariableValue>;
