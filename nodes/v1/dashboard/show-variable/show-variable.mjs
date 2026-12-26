import { byName, has, keyPanelEnvironments, named, one, pageOf, rowOf, withValues } from "../variables/lib.mjs";

const PAGE_SIZE = 20;

export default function execute({ known, opened, name, query }) {
  const values = new Map(withValues(known, opened).filter((variable) => variable.name === name).map((variable) => [variable.environmentId, variable]));
  const roots = keyPanelEnvironments(known.environments);
  const branches = known.environments.filter((e) => e.type === "PREVIEW" && e.parentEnvironmentId !== null).sort((a, b) => byName(a.branchName, b.branchName));
  const set = branches.filter((branch) => values.has(branch.id));
  const search = one(query.branchSearch);
  const { items, pagination } = pageOf(set.filter((branch) => has(branch.branchName ?? "", search)), one(query.branchPage), PAGE_SIZE);
  const preview = roots.find((environment) => environment.type === "PREVIEW");
  return {
    page: {
      key: name,
      exists: values.size > 0,
      availabilityEnabled: false,
      environments: roots.map((environment) => ({ environment: named(environment), variable: values.has(environment.id) ? rowOf(values.get(environment.id), environment) : null })),
      branches: { variables: items.map((branch) => rowOf(values.get(branch.id), branch)), search, pagination },
      unsetBranches: branches.filter((branch) => !values.has(branch.id)).map(({ id, branchName }) => ({ id, branchName })),
      counts: { previewBase: preview ? (values.has(preview.id) ? "set" : "unset") : "none", branchesSet: set.length, branches: branches.length },
    },
  };
}
