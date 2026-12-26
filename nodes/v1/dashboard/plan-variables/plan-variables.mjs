import { canSortEnvironmentVariablesView, has, listViewSearch, parseEnvironmentVariablesSort, viewAfterSave } from "../variables/lib.mjs";

// The platform sets these itself, as env-vars/accept@1 has them.
const RESERVED = new Set(["TRIGGER_SECRET_KEY", "TRIGGER_API_URL", "TRIGGER_RUN_TOKEN"]);
const MAX_NAME = 256;
const PAGE_SIZE = 50;
const TITLES = { DEVELOPMENT: "Development", STAGING: "Staging", PREVIEW: "Preview", PRODUCTION: "Production" };

function title({ type, branchName }) {
  return branchName ?? TITLES[type];
}

/** Nothing to save, and the error beside its field; none is the form as a whole. */
function refused(message, field = "") {
  return { places: [], items: [], secret: null, secretOfNew: false, answer: { problem: { message, fields: { [field]: message } } } };
}

function wrongName(name) {
  if (!name) return "Key is required";
  if (!/^\w+$/.test(name)) return "Keys can only use alphanumeric characters and underscores";
  return name.length > MAX_NAME ? `Key must be ${MAX_NAME} characters or fewer.` : undefined;
}

/** The list as it is after the save: showing one of the environments saved to, on the page the first key is on. */
function landing(known, environmentIds, name, address) {
  const { environments, current, variables } = known;
  const params = address.searchParams;
  params.delete("availability");
  const { searchParams, view } = viewAfterSave({ searchParams: params, environments, currentEnvironmentId: current.id, currentEnvironmentType: current.type, savedEnvironmentIds: environmentIds });
  const next = new URLSearchParams(searchParams);
  next.delete("page");
  const search = next.get("search") ?? undefined;
  const sort = canSortEnvironmentVariablesView(view) ? parseEnvironmentVariablesSort(next.get("sort")) : undefined;
  const others = new Set(variables.filter((v) => v.name !== name && view.environmentIds.includes(v.environmentId) && has(v.name, search)).map((v) => v.name));
  // What was just saved is the newest: first in one order, last in the other.
  const before = !has(name, search) || sort === "updated" ? 0 : sort ? others.size : [...others].filter((other) => other < name).length;
  const page = Math.floor(before / PAGE_SIZE) + 1;
  if (page > 1) next.set("page", String(page));
  return listViewSearch(next, ["branchSearch", "branchPage"]);
}

export default function execute({ known, asked, referer, listPath }) {
  const environmentIds = [...new Set([asked.environmentIds ?? []].flat().filter((id) => typeof id === "string" && id !== ""))];
  if (environmentIds.length === 0) return refused("At least one environment is required", "environmentIds");
  const targets = known.environments.filter((environment) => environmentIds.includes(environment.id));
  if (targets.length < environmentIds.length) return refused("One or more of the selected environments is not writable by you.", "environmentIds");
  const sent = [asked.variables ?? []].flat().map((variable) => ({ key: String(variable?.key ?? ""), value: String(variable?.value ?? "") }));
  if (sent.length === 0) return refused("At least one variable is required", "variables");
  for (const [i, { key }] of sent.entries()) {
    const wrong = wrongName(key);
    if (wrong) return refused(wrong, `variables[${i}].key`);
  }
  if (sent.some(({ value }) => value.trim() === "")) return refused("Environment variable values can't be empty.");
  const kept = sent.filter(({ key }) => !RESERVED.has(key));
  if (kept.length === 0) return refused("You must set at least one valid variable. All the variables submitted are not allowed.", "variables");
  if (asked.override !== "true" && asked.override !== true) {
    for (const [i, { key }] of sent.entries()) {
      const already = targets.filter((environment) => known.variables.some((v) => v.name === key && v.environmentId === environment.id));
      if (already.length > 0) return refused(`Variable already set in ${already.map(({ type }) => TITLES[type]).join(", ")}.`, `variables[${i}].key`);
    }
  }

  const address = URL.canParse(referer ?? "") ? new URL(referer) : new URL(listPath, "http://dashboard");
  const path = address.pathname.startsWith(listPath) ? address.pathname.replace(/\/new$/, "") : listPath;
  // The needs attention page stays as it was; the list may turn to an environment that was saved to.
  const search = path.startsWith(`${listPath}/attention`) ? address.search : landing(known, environmentIds, kept[0].key, address);
  const isSecret = asked.isSecret === "true" || asked.isSecret === true;
  // The last of two values for one key wins, as when they are saved one after the other.
  const saved = [...new Map(kept.map((variable) => [variable.key, variable])).values()].flatMap(({ key, value }) => environmentIds.map((environmentId) => ({ key, value, environmentId })));
  return {
    places: saved.map(({ key, environmentId }) => ({ name: key, environmentId })),
    items: saved.map(({ key, value, environmentId }) => ({ plaintext: value, aad: `${environmentId}/${key}` })),
    secret: asked.secretTouched === "true" ? isSecret : null,
    secretOfNew: isSecret,
    answer: {
      toast: { message: `Added ${kept.length === 1 ? kept[0].key : `${kept.length} variables`} to ${new Intl.ListFormat("en").format(targets.map(title))}`, type: "success" },
      redirectTo: `${path}${search}`,
    },
  };
}
