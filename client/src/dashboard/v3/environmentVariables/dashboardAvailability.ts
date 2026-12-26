// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/dashboardAvailability.ts.
import { z } from "zod";
import type { EnvironmentVariableAvailability } from "~/v3/environmentVariables/availability";

const BUILD_ONLY_KEY_PREFIX = "TRIGGER_BUILD_";

export const RUNS_ONLY: EnvironmentVariableAvailability = { runs: true, builds: false };

const formBoolean = (fallback: boolean) =>
  z.preprocess((value) => (value === undefined ? fallback : value === "true"), z.boolean());

export const availabilityFormFields = {
  availableInRuns: formBoolean(true),
  availableInBuilds: formBoolean(false),
  availabilityTouched: formBoolean(false),
};

/** Builds too when every key is a build-only name. */
export function startingAvailability(keys: string[]): EnvironmentVariableAvailability {
  const named = keys.filter((key) => key !== "");
  return {
    runs: true,
    builds: named.length > 0 && named.every((key) => key.startsWith(BUILD_ONLY_KEY_PREFIX)),
  };
}

/** The boxes the user set away from the keys' default; the others follow the keys. */
export type AvailabilityChoice = Partial<EnvironmentVariableAvailability>;

/** A click sets its box, or lets it follow the keys again when it lands on their default. */
export function chooseAvailability(
  choice: AvailabilityChoice,
  click: AvailabilityChoice,
  starting: EnvironmentVariableAvailability
): AvailabilityChoice {
  const next = { ...choice };
  for (const field of ["runs", "builds"] as const) {
    const value = click[field];
    if (value === undefined) continue;
    if (value === starting[field]) delete next[field];
    else next[field] = value;
  }
  return next;
}

export function shownAvailability(
  choice: AvailabilityChoice,
  starting: EnvironmentVariableAvailability
): EnvironmentVariableAvailability {
  return { runs: choice.runs ?? starting.runs, builds: choice.builds ?? starting.builds };
}

export const AVAILABLE_NOWHERE_MESSAGE = "Select Runs, Builds or both.";
export const DEVELOPMENT_BUILDS_ONLY_MESSAGE =
  "Development has no builds, so a value there must be available in runs.";
export const VAULT_RUNS_ONLY_MESSAGE =
  "A value protected by Secret Proxy is available in runs only.";
