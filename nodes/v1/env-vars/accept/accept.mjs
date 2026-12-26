// The platform sets these itself; a customer's value must never reach a run.
const RESERVED = new Set(["TRIGGER_SECRET_KEY", "TRIGGER_API_URL", "TRIGGER_RUN_TOKEN"]);
const MAX_NAME = 256;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

export default function execute({ variables, availability, environmentType }) {
  if (availability && !availability.runs && !availability.builds) fail("available_nowhere", "A value must be available in runs, in builds or in both.");
  if (availability && !availability.runs && environmentType === "DEVELOPMENT") {
    fail("runs_required", "Development has no builds, so a value there must be available in runs.");
  }
  const sent = Array.isArray(variables) ? variables : Object.entries(variables).map(([name, value]) => ({ name, value }));
  const allowed = sent.filter(({ name }) => !RESERVED.has(name));
  const kept = allowed.filter(({ name, value }) => name.trim() !== "" && value.trim() !== "");
  if (kept.some(({ name }) => name.length > MAX_NAME)) fail("name_too_long", `Key must be ${MAX_NAME} characters or fewer.`);
  if (kept.length === 0) {
    fail("no_valid_variable", `You must set at least one valid variable.${allowed.length < sent.length ? " All the variables submitted are not allowed." : ""}`);
  }
  return {
    variables: kept,
    names: JSON.stringify(kept.map(({ name }) => name)),
    inRuns: availability?.runs ?? null,
    inBuilds: availability?.builds ?? null,
  };
}
