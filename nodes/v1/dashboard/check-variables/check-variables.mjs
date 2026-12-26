import {
  ATTENTION_KINDS,
  attentionTargetEnvironment,
  byName,
  filterForEnvironmentType,
  has,
  IGNORED_ATTENTION_VIEW,
  many,
  missingAttentionSources,
  named,
  one,
  pageOf,
  parseAttentionKind,
  reasonsOf,
  RECENT_ATTENTION_WINDOW_MS,
  rowOf,
  withValues,
} from "../variables/lib.mjs";

const PAGE_SIZE = 50;
const NEVER = "1970-01-01T00:00:00.000Z";
const FIRST = ["missing", "empty", "recent"];

function inOrder(kind) {
  if (kind === "recent") return (a, b) => byName(b.here.updatedAt, a.here.updatedAt) || byName(a.name, b.name);
  if (kind) return (a, b) => byName(a.name, b.name);
  const place = (key) => FIRST.findIndex((reason) => key.kinds.includes(reason));
  return (a, b) => place(a) - place(b) || byName(a.name, b.name);
}

function rowFor(key, target, sources, ignores) {
  const said = {
    kinds: ATTENTION_KINDS.filter((kind) => key.kinds.includes(kind)),
    ignored: key.ignored.map((kind) => {
      const ignore = ignores.find((i) => i.environmentId === target.id && i.name === key.name && i.reason === kind);
      return { kind, createdAt: ignore?.createdAt, createdBy: ignore?.createdBy ?? null };
    }),
  };
  if (key.here) return { ...rowOf(key.here, target), ...(key.here.isSecret && key.here.value.trim() === "" ? { emptySecret: true } : {}), ...said };
  const nothing = { name: key.name, value: "", isSecret: false, inRuns: true, inBuilds: false, version: 0, updatedBy: null, updatedAt: NEVER };
  return { ...rowOf(nothing, target), ...said, notSetHere: { setIn: sources.filter((source) => key.sources.includes(source.id)).map(named) } };
}

export default function execute({ known, opened, query }, ctx) {
  const { environments, current, hasStaging, ignores } = known;
  const target = attentionTargetEnvironment({ environments, env: one(query.env), branches: many(query.branch), currentEnvironmentId: current.id, currentEnvironmentType: current.type });
  if (!target) return { page: null };
  const sources = missingAttentionSources(target, environments);
  const search = one(query.search);
  const kind = parseAttentionKind(one(query.kind)) === "oidc" ? undefined : parseAttentionKind(one(query.kind));
  const keys = reasonsOf(withValues(known, opened).filter((v) => has(v.name, search)), ignores, target, sources, ctx.now, RECENT_ATTENTION_WINDOW_MS);
  const isListed = (key, view) => (view === IGNORED_ATTENTION_VIEW ? key.ignored.length > 0 : view ? key.kinds.includes(view) : key.kinds.length > 0);
  const count = (view) => keys.filter((key) => isListed(key, view)).length;
  const { items, pagination } = pageOf(keys.filter((key) => isListed(key, kind)).sort(inOrder(kind)), one(query.page), PAGE_SIZE);
  return {
    page: {
      environments,
      hasStaging,
      writableEnvironmentIds: environments.map((environment) => environment.id),
      allowEmptyEnvironmentVariableValues: false,
      availabilityEnabled: false,
      filter: filterForEnvironmentType(target.type),
      filterEnvironmentIds: [target.id],
      filterBranchEnvironmentIds: [],
      target,
      isReadable: true,
      hasOidc: false,
      kind,
      counts: { empty: count("empty"), missing: count("missing"), recent: count("recent"), oidc: 0, all: count(undefined), ignored: count(IGNORED_ATTENTION_VIEW) },
      sources,
      readableSourceIds: sources.map((source) => source.id),
      rows: items.map((key) => rowFor(key, target, sources, ignores)),
      pagination,
      search,
    },
  };
}
