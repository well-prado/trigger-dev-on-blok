import { availabilityReading, effectiveAvailability } from "./original.mjs";

export * from "./original.mjs";

/** Every value beside its variable: `opened` is in the order of `known.variables`. */
export function withValues(known, opened) {
  return known.variables.map((variable, i) => ({ ...variable, value: opened[i]?.plaintext ?? "" }));
}

/** A page of a list, and what the pages say of where they are. */
export function pageOf(items, asked, size) {
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const wanted = /^[1-9]\d{0,8}$/.test(asked ?? "") ? Number(asked) : 1;
  const currentPage = Math.min(wanted, totalPages);
  return { items: items.slice((currentPage - 1) * size, currentPage * size), pagination: { currentPage, totalPages, totalCount: items.length } };
}

/** A query parameter that may come once, many times or not at all. */
export function many(value) {
  return value === undefined || value === null ? [] : [value].flat();
}

export function one(value) {
  return many(value)[0]?.trim() || undefined;
}

export function has(name, search) {
  return !search || name.toLowerCase().includes(search.toLowerCase());
}

export function byName(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** What a page says of an environment beside a value. */
export function named({ type, id, branchName }) {
  return { type, id, branchName };
}

/** A value as the pages show it. The value of a secret stays here. */
export function rowOf(variable, environment) {
  return {
    id: variable.name,
    key: variable.name,
    environment: named(environment),
    value: variable.isSecret ? "" : variable.value,
    isSecret: variable.isSecret,
    availability: availabilityReading(
      effectiveAvailability({ availableInRuns: variable.inRuns, availableInBuilds: variable.inBuilds }, { inVault: false, environmentType: environment.type }),
    ),
    version: variable.version,
    lastUpdatedBy: variable.updatedBy ? { type: "user", userId: variable.updatedBy.id } : null,
    updatedByUser: variable.updatedBy,
    updatedAt: variable.updatedAt,
  };
}

/** Which keys need a look in one environment, and why. A reason a person ignored counts apart. */
export function reasonsOf(variables, ignores, target, sources, now, window) {
  const setElsewhere = new Set(sources.map((source) => source.id));
  const ignored = new Set(ignores.filter((i) => i.environmentId === target.id).map((i) => `${i.name}:${i.reason}`));
  const keys = new Map();
  for (const variable of variables) {
    const key = keys.get(variable.name) ?? { name: variable.name, sources: [] };
    if (variable.environmentId === target.id) key.here = variable;
    else if (setElsewhere.has(variable.environmentId)) key.sources.push(variable.environmentId);
    keys.set(variable.name, key);
  }
  return [...keys.values()].map((key) => {
    const found = {
      empty: key.here !== undefined && key.here.value.trim() === "",
      missing: key.here === undefined && key.sources.length > 0,
      recent: key.here !== undefined && Date.parse(key.here.updatedAt) >= now - window,
    };
    const kinds = Object.keys(found).filter((kind) => found[kind]);
    return { ...key, kinds: kinds.filter((kind) => !ignored.has(`${key.name}:${kind}`)), ignored: kinds.filter((kind) => ignored.has(`${key.name}:${kind}`)) };
  });
}
