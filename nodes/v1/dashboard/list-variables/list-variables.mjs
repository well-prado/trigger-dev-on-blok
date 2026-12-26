import {
  ATTENTION_KINDS,
  attentionTargetEnvironment,
  byName,
  canSortEnvironmentVariablesView,
  has,
  many,
  missingAttentionSources,
  one,
  pageOf,
  parseEnvironmentVariablesFilter,
  parseEnvironmentVariablesSort,
  reasonsOf,
  RECENT_ATTENTION_WINDOW_MS,
  rowOf,
  selectEnvironmentVariablesFilter,
  withValues,
} from "../variables/lib.mjs";

const PAGE_SIZE = 50;

/** The names in the order of the page: by name, or by the time of the value that puts each first. */
function ordered(variables, sort) {
  const names = new Map();
  for (const { name, updatedAt } of variables) {
    const at = names.get(name);
    names.set(name, at === undefined || (sort === "updated" ? updatedAt > at : updatedAt < at) ? updatedAt : at);
  }
  const sorted = [...names].sort(([a, x], [b, y]) => (sort && byName(x, y) !== 0 ? (sort === "updated" ? byName(y, x) : byName(x, y)) : byName(a, b)));
  return sorted.map(([name]) => name);
}

export default function execute({ known, opened, query }, ctx) {
  const { environments, current, hasStaging } = known;
  const variables = withValues(known, opened);
  const requested = { env: one(query.env), branches: many(query.branch) };
  const view = selectEnvironmentVariablesFilter({
    environments,
    requested: parseEnvironmentVariablesFilter(requested.env),
    requestedBranches: requested.branches,
    currentEnvironmentId: current.id,
    currentEnvironmentType: current.type,
  });
  const asked = parseEnvironmentVariablesSort(one(query.sort));
  const sort = canSortEnvironmentVariablesView(view) ? asked : undefined;
  const search = one(query.search);
  const listed = environments.filter((environment) => view.environmentIds.includes(environment.id));
  const inView = variables.filter((variable) => view.environmentIds.includes(variable.environmentId) && has(variable.name, search));
  const { items, pagination } = pageOf(ordered(inView, sort), one(query.page), PAGE_SIZE);

  const target = attentionTargetEnvironment({ environments, env: requested.env, branches: requested.branches, currentEnvironmentId: current.id, currentEnvironmentType: current.type });
  // What is empty is left out of this count, as in the original: only the page itself says it.
  const attention = target && reasonsOf(variables, known.ignores, target, missingAttentionSources(target, environments), ctx.now, RECENT_ATTENTION_WINDOW_MS);
  const ids = environments.map((environment) => environment.id);
  return {
    page: {
      vaultEnabled: false,
      canEnableVault: false,
      vaultDisable: null,
      environmentVariables: items.flatMap((name) => {
        const rows = listed.flatMap((environment) => inView.filter((v) => v.name === name && v.environmentId === environment.id).map((v) => rowOf(v, environment)));
        return sort ? rows.sort((a, b) => (sort === "updated" ? byName(b.updatedAt, a.updatedAt) : byName(a.updatedAt, b.updatedAt))) : rows;
      }),
      allowEmptyEnvironmentVariableValues: false,
      availabilityEnabled: false,
      availabilityCliVersion: "4.9.8",
      availabilityUnreadable: false,
      environments,
      filter: view.filter,
      filterEnvironmentIds: view.environmentIds,
      filterBranchEnvironmentIds: view.branchEnvironmentIds ?? [],
      attentionCount: attention?.filter((key) => key.kinds.some((kind) => kind !== "empty" && ATTENTION_KINDS.includes(kind))).length,
      projectHasNoVariables: variables.length === 0,
      hasStaging,
      vercelIntegration: null,
      accessibleEnvironmentIds: ids,
      writableEnvironmentIds: ids,
      pagination,
      search,
      auditLog: null,
    },
  };
}
