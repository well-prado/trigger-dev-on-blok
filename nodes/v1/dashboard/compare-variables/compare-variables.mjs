import { byName, compareEnvironmentVariables, compareSideValue, has, isCompareRowListed, many, one, pageOf, parseCompareKind, resolveCompareSides, withValues } from "../variables/lib.mjs";

const PAGE_SIZE = 50;
const MOST_CHOSEN = 100;

function side(environment) {
  return { value: compareSideValue(environment), environment, isReadable: true, isWritable: true };
}

export default function execute({ known, opened, query }) {
  const { environments } = known;
  const sides = resolveCompareSides({ environments, left: one(query.left), right: one(query.right), currentEnvironmentId: known.current.id });
  if (!sides) return { page: null };
  const { left, right } = sides;
  const search = one(query.search);
  const chosen = [...new Set(many(query.key).filter((key) => /^\w+$/.test(key)))].slice(0, MOST_CHOSEN);
  const variables = withValues(known, opened).filter((variable) => has(variable.name, search) && (chosen.length === 0 || chosen.includes(variable.name)));
  const keys = new Map();
  for (const variable of variables) {
    const at = variable.environmentId === left.id ? "left" : variable.environmentId === right.id ? "right" : undefined;
    // A key asked for by name is listed even when neither side has it.
    if (at === undefined && chosen.length === 0) continue;
    const key = keys.get(variable.name) ?? { id: variable.name, key: variable.name };
    if (at) key[at] = { isSecret: variable.isSecret, value: variable.value };
    keys.set(variable.name, key);
  }
  // A branch uses the values of Preview it has none of its own for: those are no difference.
  const branch = left.parentEnvironmentId === right.id ? "left" : right.parentEnvironmentId === left.id ? "right" : undefined;
  const compared = [...keys.values()].filter((key) => !branch || key[branch] || (!key.left && !key.right)).sort((a, b) => byName(a.key, b.key));
  const { rows, counts, mixedSecretCount } = compareEnvironmentVariables(compared);
  const kind = parseCompareKind(one(query.kind));
  const { items, pagination } = pageOf(rows.filter((row) => isCompareRowListed(row, kind)), one(query.page), PAGE_SIZE);
  return {
    page: {
      environments,
      left: side(left),
      right: side(right),
      inheritedCount: keys.size - compared.length,
      kind,
      search,
      selectedKeyCount: chosen.length > 0 ? new Set(known.variables.map((v) => v.name).filter((name) => chosen.includes(name))).size : undefined,
      emptyValuesAllowed: false,
      counts,
      mixedSecretCount,
      rows: items,
      pagination,
    },
  };
}
