// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): how the environment variables pages pick, compare and list values, from the files of its v3/environmentVariables folder.
// The values of the `env` search param on the environment variables page.
const ENVIRONMENT_VARIABLES_FILTERS = ["dev", "stg", "prod", "preview", "all"];

// In the order the options are shown.
const TYPE_FILTERS = [
    { filter: "dev", type: "DEVELOPMENT" },
    { filter: "stg", type: "STAGING" },
    { filter: "preview", type: "PREVIEW" },
    { filter: "prod", type: "PRODUCTION" },
];

// Full names accepted in `env` (and the compare view's sides). Links keep writing the short values.
const FILTER_ALIASES = {
    development: "dev",
    staging: "stg",
    production: "prod",
};

/** Reads an `env` value: a short value or a full environment name, in any case. */
export function parseEnvironmentVariablesFilter(value) {
    if (typeof value !== "string") {
        return undefined;
    }
    const lower = value.toLowerCase();
    // Own properties only: `constructor` or `__proto__` must not resolve to Object's.
    return ((Object.hasOwn(FILTER_ALIASES, lower) ? FILTER_ALIASES[lower] : undefined) ??
        ENVIRONMENT_VARIABLES_FILTERS.find((filter) => filter === lower));
}

export function environmentTypeForFilter(filter) {
    return TYPE_FILTERS.find((entry) => entry.filter === filter).type;
}

export function filterForEnvironmentType(type) {
    return TYPE_FILTERS.find((entry) => entry.type === type).filter;
}

/** The `branch` search param value that asks for every preview branch, even on a branch URL. */
export const ALL_BRANCHES = "all";

/**
 * Picks the environments whose variables the page lists.
 *
 * Preview lists the Preview base plus its branches: the requested branches when any are
 * requested by name (or, without a usable request, the current environment when it is a preview
 * branch), every branch otherwise. Unknown names are ignored. `ALL_BRANCHES` asks for every
 * branch. Other type filters list the environments of that type that aren't branches, plus the
 * current environment when it is a branch of that type (a branch runs with its parent's values
 * and its own). "all" lists every environment. With no usable request the filter is the current
 * environment's type (or `currentEnvironmentType` when the current environment isn't in the
 * list, as with an archived branch), and "all" when there is neither.
 */
export function selectEnvironmentVariablesFilter({ environments, requested, requestedBranches = [], currentEnvironmentId, currentEnvironmentType, }) {
    const all = { filter: "all", environmentIds: environments.map((e) => e.id) };
    const current = environments.find((environment) => environment.id === currentEnvironmentId);
    const forPreview = () => {
        const branches = environments.filter((environment) => environment.type === "PREVIEW" && environment.parentEnvironmentId !== null);
        const requested = branches.filter((environment) => environment.branchName !== null && requestedBranches.includes(environment.branchName));
        const current = branches.filter((environment) => environment.id === currentEnvironmentId);
        const picked = requestedBranches.includes(ALL_BRANCHES)
            ? []
            : requested.length > 0
                ? requested
                : current;
        const pickedIds = new Set(picked.map((environment) => environment.id));
        return {
            filter: "preview",
            environmentIds: environments
                .filter((environment) => environment.type === "PREVIEW" &&
                (environment.parentEnvironmentId === null ||
                    pickedIds.size === 0 ||
                    pickedIds.has(environment.id)))
                .map((environment) => environment.id),
            branchEnvironmentIds: picked.map((environment) => environment.id),
        };
    };
    const forFilter = (filter) => {
        if (filter === "preview") {
            return forPreview();
        }
        const type = environmentTypeForFilter(filter);
        return {
            filter,
            environmentIds: environments
                .filter((environment) => environment.type === type &&
                (environment.parentEnvironmentId === null || environment.id === currentEnvironmentId))
                .map((environment) => environment.id),
        };
    };
    if (requested === "all") {
        return all;
    }
    if (requested) {
        const selection = forFilter(requested);
        // A type the project doesn't have is treated like no request.
        if (selection.environmentIds.length > 0) {
            return selection;
        }
    }
    const fallbackType = current?.type ?? currentEnvironmentType;
    if (fallbackType) {
        const selection = forFilter(filterForEnvironmentType(fallbackType));
        if (selection.environmentIds.length > 0) {
            return selection;
        }
    }
    return all;
}

const ENVIRONMENT_VARIABLES_SORTS = ["updated", "updated-asc"];

/**
 * Whether a view can be sorted by last update. Only where the sort reads a bounded number of
 * values: a view of one environment, or Preview narrowed to one branch (the Preview base plus
 * that branch). "All" and Preview with every branch or several can't, and list alphabetically
 * whatever sort is asked for.
 */
export function canSortEnvironmentVariablesView(view) {
    if (view.filter === "all") {
        return false;
    }
    if (view.environmentIds.length === 1) {
        return true;
    }
    return (view.filter === "preview" &&
        view.branchEnvironmentIds?.length === 1 &&
        view.environmentIds.length === 2);
}

export function parseEnvironmentVariablesSort(value) {
    return ENVIRONMENT_VARIABLES_SORTS.find((sort) => sort === value);
}

// The search params that describe the list view: its filter, branches, search, sort and page.
const LIST_VIEW_SEARCH_PARAMS = ["env", "branch", "availability", "search", "sort", "page"];

/**
 * The list view's search params from a URL (or its search params), as a query string ("?..." or ""), so an
 * action can send the user back to the view they acted from. Other params are dropped, apart
 * from the ones named in `alsoKeep`.
 */
export function listViewSearch(url, alsoKeep = []) {
    const searchParams = url instanceof URLSearchParams ? url : new URL(url).searchParams;
    const kept = new URLSearchParams();
    for (const name of [...LIST_VIEW_SEARCH_PARAMS, ...alsoKeep]) {
        for (const value of searchParams.getAll(name)) {
            if (value) {
                kept.append(name, value);
            }
        }
    }
    const search = kept.toString();
    return search ? `?${search}` : "";
}

/**
 * The list view to open after values were saved into `savedEnvironmentIds`, from the view
 * they were saved from (its `env` and `branch` params). When one of the saved environments is in
 * view, the view stays. Otherwise it switches to show them: the one environment's filter (for a
 * Preview branch, Preview narrowed to that branch alone), or "all" for several. A switch drops a
 * sort the new view can't apply. Search and other params are kept; `page` is left to the caller.
 */
export function viewAfterSave({ searchParams, environments, currentEnvironmentId, currentEnvironmentType, savedEnvironmentIds, }) {
    const select = (params) => selectEnvironmentVariablesFilter({
        environments,
        requested: parseEnvironmentVariablesFilter(params.get("env")),
        requestedBranches: params.getAll("branch"),
        currentEnvironmentId,
        currentEnvironmentType,
    });
    const view = select(searchParams);
    if (savedEnvironmentIds.some((id) => view.environmentIds.includes(id))) {
        return { searchParams, view, switched: false };
    }
    const saved = environments.filter((environment) => savedEnvironmentIds.includes(environment.id));
    const next = new URLSearchParams(searchParams);
    next.delete("branch");
    const only = saved.length === 1 ? saved[0] : undefined;
    if (only?.type === "PREVIEW" && only.parentEnvironmentId !== null && only.branchName) {
        next.set("env", "preview");
        next.set("branch", only.branchName);
    }
    else if (only && only.parentEnvironmentId === null) {
        next.set("env", filterForEnvironmentType(only.type));
    }
    else {
        next.set("env", "all");
    }
    const nextView = select(next);
    if (!canSortEnvironmentVariablesView(nextView)) {
        next.delete("sort");
    }
    return { searchParams: next, view: nextView, switched: true };
}

// The order the panel lists a key's environments in: the same as the page's filter options.
const KEY_PANEL_ENVIRONMENT_ORDER = [
    "DEVELOPMENT",
    "STAGING",
    "PREVIEW",
    "PRODUCTION",
];

/** The environments a key's panel has a row for: every one that isn't a branch, in filter order. */
export function keyPanelEnvironments(environments) {
    return KEY_PANEL_ENVIRONMENT_ORDER.flatMap((type) => environments.filter((environment) => environment.type === type && environment.parentEnvironmentId === null));
}

// The needs-attention page: one environment's keys that are empty, missing, changed recently or
// could be replaced with OIDC.
export const ATTENTION_KINDS = ["empty", "missing", "recent", "oidc"];

/** How far back "Changed recently" looks. */
export const RECENT_ATTENTION_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The kinds a team can ignore. "Changed recently" clears itself after a day. */
export const IGNORABLE_ATTENTION_KINDS = ["empty", "missing", "oidc"];

/** The page's last tab: the reasons the team ignored, which the other tabs leave out. */
export const IGNORED_ATTENTION_VIEW = "ignored";

export function parseAttentionKind(value) {
    return value === IGNORED_ATTENTION_VIEW
        ? IGNORED_ATTENTION_VIEW
        : ATTENTION_KINDS.find((kind) => kind === value);
}

/**
 * The environment the page looks at: the root environment `env` names (Preview: the Preview base),
 * unless the list it came from showed All or named branches. Then the current environment, or its
 * Preview base when it is a branch.
 */
export function attentionTargetEnvironment({ environments, env, branches, currentEnvironmentId, currentEnvironmentType, }) {
    const root = (type) => environments.find((environment) => environment.type === type && environment.parentEnvironmentId === null);
    const filter = parseEnvironmentVariablesFilter(env);
    const namesBranches = branches.some((branch) => branch !== "all");
    if (filter && filter !== "all" && !(filter === "preview" && namesBranches)) {
        const picked = root(environmentTypeForFilter(filter));
        if (picked) {
            return picked;
        }
    }
    const current = environments.find((environment) => environment.id === currentEnvironmentId);
    return (root(current?.type ?? currentEnvironmentType) ??
        environments.find((e) => !e.parentEnvironmentId));
}

/**
 * The environments "Missing here" looks in for keys `target` lacks: every other root Dev, Staging
 * and Prod environment (Dev is only the user's own).
 */
export function missingAttentionSources(target, environments) {
    return environments.filter((environment) => environment.id !== target.id &&
        environment.parentEnvironmentId === null &&
        environment.type !== "PREVIEW");
}

/** The most keys a comparison can be limited to: the list's selection limit. */
const COMPARE_SELECTED_KEYS_LIMIT = 100;

const BRANCH_SIDE_PREFIX = "branch:";

function isPreviewBranch(environment) {
    return (environment.type === "PREVIEW" &&
        environment.parentEnvironmentId !== null &&
        environment.branchName !== null);
}

/** The environments a side can be: every one that isn't a branch, and each Preview branch. */
export function compareSideEnvironments(environments) {
    return environments.filter((environment) => environment.parentEnvironmentId === null || isPreviewBranch(environment));
}

/**
 * An environment as a `left` or `right` value: the list's `env` values (dev, stg, prod, and
 * preview for the Preview base), or `branch:<name>` for a Preview branch.
 */
export function compareSideValue(environment) {
    return isPreviewBranch(environment)
        ? `${BRANCH_SIDE_PREFIX}${environment.branchName}`
        : filterForEnvironmentType(environment.type);
}

function findCompareSide(environments, value) {
    if (!value) {
        return undefined;
    }
    if (value.startsWith(BRANCH_SIDE_PREFIX)) {
        const name = value.slice(BRANCH_SIDE_PREFIX.length);
        return environments.find((environment) => isPreviewBranch(environment) && environment.branchName === name);
    }
    const filter = parseEnvironmentVariablesFilter(value);
    if (!filter || filter === "all") {
        return undefined;
    }
    const type = environmentTypeForFilter(filter);
    return environments.find((environment) => environment.type === type && environment.parentEnvironmentId === null);
}

/** The right side a left side starts against: Prod, or Staging when the left is Prod. */
function defaultCompareRight(environments, left) {
    const order = ["PRODUCTION", "STAGING", "PREVIEW", "DEVELOPMENT"];
    for (const type of order) {
        const environment = environments.find((candidate) => candidate.type === type &&
            candidate.parentEnvironmentId === null &&
            candidate.id !== left.id);
        if (environment) {
            return environment;
        }
    }
    return undefined;
}

/**
 * The two environments to compare. An unknown left is the current environment (or, when that
 * can't be a side, the first one that can). An unknown right, or one equal to the left, is the
 * left's default. Undefined when the project has fewer than two environments to compare.
 */
export function resolveCompareSides({ environments, left, right, currentEnvironmentId, }) {
    const sides = compareSideEnvironments(environments);
    const resolvedLeft = findCompareSide(sides, left) ??
        sides.find((environment) => environment.id === currentEnvironmentId) ??
        sides[0];
    if (!resolvedLeft) {
        return undefined;
    }
    const requestedRight = findCompareSide(sides, right);
    const resolvedRight = requestedRight && requestedRight.id !== resolvedLeft.id
        ? requestedRight
        : defaultCompareRight(sides, resolvedLeft);
    if (!resolvedRight) {
        return undefined;
    }
    return { left: resolvedLeft, right: resolvedRight };
}

// The kinds a key can be listed under, which are also the values of the `kind` search param.
const COMPARE_KINDS = ["different", "left", "right", "empty", "same"];

export function parseCompareKind(value) {
    return COMPARE_KINDS.find((kind) => kind === value);
}

function compareKind(left, right) {
    if (!left && !right) {
        return "unset";
    }
    if (!right) {
        return "left";
    }
    if (!left) {
        return "right";
    }
    if (left.value === undefined || right.value === undefined) {
        return "uncompared";
    }
    // A secret against a plain value is never same or different: the plain value is on the page,
    // so either answer would tell the secret. Only emptiness is said, which the cells already say.
    if (left.isSecret !== right.isSecret) {
        return (left.value === "") !== (right.value === "") ? "empty" : "uncompared";
    }
    if (left.value === right.value) {
        return "same";
    }
    // A secret counts too: an empty secret is flagged as Empty, the one thing said about its value.
    if (left.value === "" || right.value === "") {
        return "empty";
    }
    return "different";
}

/** A key that isn't compared because one side is a secret and the other isn't. */
function isMixedSecretRow(kind, left, right) {
    return (kind === "uncompared" &&
        left?.value !== undefined &&
        right?.value !== undefined &&
        left.isSecret !== right.isSecret);
}

function compareCell(side, kind) {
    if (!side) {
        return { isSet: false };
    }
    // As the list masks a value the role can't read: not even whether it is a secret.
    if (side.permissionDenied) {
        return { isSet: true, value: "", isSecret: false, permissionDenied: true };
    }
    return {
        isSet: true,
        value: side.isSecret || side.value === undefined ? "" : side.value,
        isSecret: side.isSecret,
        ...(side.valueUnavailable ? { valueUnavailable: true } : {}),
        ...(side.isSecret && kind === "different" ? { differs: true } : {}),
        ...(side.isSecret && side.value === "" ? { emptySecret: true } : {}),
        ...(side.unreadable ? { unreadable: true } : {}),
    };
}

/**
 * Classifies every key and counts each kind, in one pass. Every key is counted once, so the
 * counts add up to the number of rows. A key set on neither side is only passed in when it was
 * selected, and is listed as `unset`.
 */
export function compareEnvironmentVariables(keys) {
    let mixedSecretCount = 0;
    const counts = {
        different: 0,
        left: 0,
        right: 0,
        empty: 0,
        same: 0,
        uncompared: 0,
        unset: 0,
    };
    const rows = [];
    for (const { id, key, left, right } of keys) {
        const kind = compareKind(left, right);
        counts[kind] += 1;
        if (isMixedSecretRow(kind, left, right)) {
            mixedSecretCount += 1;
        }
        rows.push({ id, key, kind, left: compareCell(left, kind), right: compareCell(right, kind) });
    }
    return { rows, counts, mixedSecretCount };
}

/**
 * Whether a row is listed. Without a kind: every key but the same ones (every difference, and
 * the keys that couldn't be compared). With one: only that kind.
 */
export function isCompareRowListed(row, kind) {
    return kind ? row.kind === kind : row.kind !== "same";
}

/** `inVault` as `effectiveProxyValues` resolves it, so including Vault through a Preview parent. */
export function effectiveAvailability(stored, context) {
    if (context.inVault)
        return { runs: true, builds: false };
    if (context.environmentType === "DEVELOPMENT") {
        return { runs: stored.availableInRuns, builds: false };
    }
    return { runs: stored.availableInRuns, builds: stored.availableInBuilds };
}

export function availabilityReading(availability) {
    if (availability.runs)
        return availability.builds ? "runs-and-builds" : "runs";
    return availability.builds ? "builds" : "none";
}
