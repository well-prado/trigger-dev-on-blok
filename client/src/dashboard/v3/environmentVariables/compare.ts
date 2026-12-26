// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/compare.ts.
import type { RuntimeEnvironmentType } from "~/data.gen";
import { environmentTypeForFilter, filterForEnvironmentType, listViewSearch, parseEnvironmentVariablesFilter } from "~/v3/environmentVariables/environmentFilter";

// The compare view's own search params, next to `search` and `page`.
export const COMPARE_LEFT_PARAM = "left";
export const COMPARE_RIGHT_PARAM = "right";
export const COMPARE_KIND_PARAM = "kind";
// Repeated, one per key: limits the comparison to those keys.
export const COMPARE_KEY_PARAM = "key";

// Well under Node's 16 KB limit on a request's headers, which the URL and the cookies share.
const COMPARE_LINK_MAX_LENGTH = 8_000;

/**
 * The list's Compare for the ticked keys, which go into the URL: a link, or disabled with why
 * when the URL would be too long for a request (keys have no length limit).
 */
export function compareSelectedLink(
  path: string
): { to: string } | { disabled: true; disabledReason: string } {
  return path.length <= COMPARE_LINK_MAX_LENGTH
    ? { to: path }
    : {
        disabled: true,
        disabledReason: "These keys are too long to compare together. Tick fewer keys.",
      };
}

/**
 * The compare view's search params from a URL (or its search params), as a query string ("?..."
 * or ""): the sides, the kind, the selected keys, the search and the page, and the list's filter to go
 * back to. Other params (the key panel's own) are dropped.
 */
export function compareViewSearch(url: string | URL | URLSearchParams): string {
  return listViewSearch(url, [
    COMPARE_LEFT_PARAM,
    COMPARE_RIGHT_PARAM,
    COMPARE_KIND_PARAM,
    COMPARE_KEY_PARAM,
  ]);
}

type CompareEnvironment = {
  id: string;
  type: RuntimeEnvironmentType;
  parentEnvironmentId: string | null;
  branchName: string | null;
};

const BRANCH_SIDE_PREFIX = "branch:";

function isPreviewBranch(environment: CompareEnvironment): boolean {
  return (
    environment.type === "PREVIEW" &&
    environment.parentEnvironmentId !== null &&
    environment.branchName !== null
  );
}

/** The environments a side can be: every one that isn't a branch, and each Preview branch. */
export function compareSideEnvironments<T extends CompareEnvironment>(environments: T[]): T[] {
  return environments.filter(
    (environment) => environment.parentEnvironmentId === null || isPreviewBranch(environment)
  );
}

/**
 * An environment as a `left` or `right` value: the list's `env` values (dev, stg, prod, and
 * preview for the Preview base), or `branch:<name>` for a Preview branch.
 */
export function compareSideValue(environment: CompareEnvironment): string {
  return isPreviewBranch(environment)
    ? `${BRANCH_SIDE_PREFIX}${environment.branchName}`
    : filterForEnvironmentType(environment.type);
}

function findCompareSide<T extends CompareEnvironment>(
  environments: T[],
  value: string | null | undefined
): T | undefined {
  if (!value) {
    return undefined;
  }
  if (value.startsWith(BRANCH_SIDE_PREFIX)) {
    const name = value.slice(BRANCH_SIDE_PREFIX.length);
    return environments.find(
      (environment) => isPreviewBranch(environment) && environment.branchName === name
    );
  }
  const filter = parseEnvironmentVariablesFilter(value);
  if (!filter || filter === "all") {
    return undefined;
  }
  const type = environmentTypeForFilter(filter);
  return environments.find(
    (environment) => environment.type === type && environment.parentEnvironmentId === null
  );
}

/** The right side a left side starts against: Prod, or Staging when the left is Prod. */
function defaultCompareRight<T extends CompareEnvironment>(
  environments: T[],
  left: T
): T | undefined {
  const order: RuntimeEnvironmentType[] = ["PRODUCTION", "STAGING", "PREVIEW", "DEVELOPMENT"];
  for (const type of order) {
    const environment = environments.find(
      (candidate) =>
        candidate.type === type &&
        candidate.parentEnvironmentId === null &&
        candidate.id !== left.id
    );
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
export function resolveCompareSides<T extends CompareEnvironment>({
  environments,
  left,
  right,
  currentEnvironmentId,
}: {
  /** The environments the user can see. */
  environments: T[];
  left?: string | null;
  right?: string | null;
  currentEnvironmentId?: string;
}): { left: T; right: T } | undefined {
  const sides = compareSideEnvironments(environments);
  const resolvedLeft =
    findCompareSide(sides, left) ??
    sides.find((environment) => environment.id === currentEnvironmentId) ??
    sides[0];
  if (!resolvedLeft) {
    return undefined;
  }

  const requestedRight = findCompareSide(sides, right);
  const resolvedRight =
    requestedRight && requestedRight.id !== resolvedLeft.id
      ? requestedRight
      : defaultCompareRight(sides, resolvedLeft);
  if (!resolvedRight) {
    return undefined;
  }

  return { left: resolvedLeft, right: resolvedRight };
}

// The kinds a key can be listed under, which are also the values of the `kind` search param.
const COMPARE_KINDS = ["different", "left", "right", "empty", "same"] as const;

/**
 * How a key differs between the two sides. `left` and `right`: set on that side only. `empty`:
 * set on both, and one side is an empty string (secret or not) while the other has a value. `different`: any other
 * two values that aren't equal. `same`: two equal values.
 */
export type CompareKind = (typeof COMPARE_KINDS)[number];

/**
 * A key has exactly one of these. `uncompared`: set on both sides, but a side's value can't be
 * read (no permission, or its encryption key is unavailable), so nothing is said about it.
 * `unset`: a selected key set on neither side.
 */
export type CompareRowKind = CompareKind | "uncompared" | "unset";

export function parseCompareKind(value: unknown): CompareKind | undefined {
  return COMPARE_KINDS.find((kind) => kind === value);
}

/**
 * One side of a row as the page gets it. A secret's value is never in it, only whether it
 * differs from the other side: no length and nothing derived from the value.
 */
export type CompareCell =
  | { isSet: false }
  | {
      isSet: true;
      /** Empty for a secret and for a value that couldn't be read. */
      value: string;
      isSecret: boolean;
      permissionDenied?: true;
      valueUnavailable?: true;
      /** A secret that isn't equal to the other side's value. */
      differs?: true;
      /** A secret set to an empty string. Nothing else about a secret's value is sent. */
      emptySecret?: true;
      /** A secret whose value can't be read (a proxy-only secret), so it can't be copied. */
      unreadable?: true;
    };

export type CompareRow = {
  id: string;
  key: string;
  kind: CompareRowKind;
  left: CompareCell;
  right: CompareCell;
};

export type CompareSideName = "left" | "right";

type CompareSideAccess = { isReadable: boolean; isWritable: boolean };

/** Whether values can be copied from a side to the other: read the source, write the target. */
export function canCopyFrom(
  sides: Record<CompareSideName, CompareSideAccess>,
  from: CompareSideName
): boolean {
  return sides[from].isReadable && sides[from === "left" ? "right" : "left"].isWritable;
}

/**
 * Whether the rows get checkboxes: only where ticking can lead to a copy. Not on the Same tab,
 * where every key already matches, nor when the role can copy neither way.
 */
export function canTickCompareRows(
  sides: Record<CompareSideName, CompareSideAccess>,
  kind: CompareKind | undefined
): boolean {
  return kind !== "same" && (canCopyFrom(sides, "left") || canCopyFrom(sides, "right"));
}

/** Why a ticked row isn't copied from a side. */
export type CopySkipReason = "notSet" | "unreadable" | "matching" | "empty";

/**
 * What copying the rows from one side to the other would do: the rows copied, as new or
 * replacing a value in the target, and the rows skipped with why. A row isn't copied when its
 * source isn't set (copying an absence would be a delete), can't be read, already matches, or is
 * empty where the organization doesn't allow empty values.
 */
export function compareCopyPlan(rows: CompareRow[], from: CompareSideName, emptyAllowed: boolean) {
  const to: CompareSideName = from === "left" ? "right" : "left";
  const copied: Array<{ row: CompareRow; replaces: boolean }> = [];
  const skipped: Record<CopySkipReason, number> = {
    notSet: 0,
    unreadable: 0,
    matching: 0,
    empty: 0,
  };
  for (const row of rows) {
    const reason = copySkipReason(row, from, emptyAllowed);
    if (reason) {
      skipped[reason] += 1;
    } else {
      copied.push({ row, replaces: row[to].isSet });
    }
  }
  return { from, to, copied, skipped };
}

export type CompareCopyPlan = ReturnType<typeof compareCopyPlan>;

export function copySkipReason(
  row: CompareRow,
  from: CompareSideName,
  emptyAllowed: boolean
): CopySkipReason | undefined {
  const source = row[from];
  if (!source.isSet) {
    return "notSet";
  }
  if (source.permissionDenied || source.valueUnavailable || source.unreadable) {
    return "unreadable";
  }
  if (row.kind === "same") {
    return "matching";
  }
  // Whitespace counts as empty, as when a value is saved. A secret is only known to be empty
  // when it is exactly "": the copy refuses the rest.
  if (!emptyAllowed && (source.isSecret ? source.emptySecret : source.value.trim() === "")) {
    return "empty";
  }
  return undefined;
}

function countLabel(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

function keysLabel(count: number) {
  return count === 1 ? "key" : "keys";
}

/** What the copy does to the target, in one sentence. */
export function copyEffectSentence({
  count,
  replaceCount,
  newCount,
  onlyKey,
  from,
  to,
}: {
  count: number;
  replaceCount: number;
  newCount: number;
  onlyKey: string | undefined;
  from: string;
  to: string;
}): string {
  if (replaceCount === count) {
    return onlyKey
      ? `The ${to} value of ${onlyKey} will be replaced by its ${from} value.`
      : `The ${to} values of these ${count} keys will be replaced by their ${from} values.`;
  }
  if (newCount === count) {
    return onlyKey
      ? `${onlyKey} will be added to ${to} with its ${from} value.`
      : `These ${count} keys will be added to ${to} with their ${from} values.`;
  }
  return `${newCount} ${keysLabel(newCount)} will be added to ${to} and ${replaceCount} existing ${to} ${countLabel(replaceCount, "value", "values")} will be replaced.`;
}

/** Why some ticked rows aren't copied, in one sentence. Undefined when none are skipped. */
export function copySkippedSentence(
  skipped: CompareCopyPlan["skipped"],
  from: string,
  to: string
): string | undefined {
  // Empty values have their own line: `copyEmptySkippedSentence`.
  const total = skipped.notSet + skipped.unreadable + skipped.matching;
  if (total === 0) {
    return undefined;
  }
  const reasons = [
    skipped.notSet > 0 && {
      count: skipped.notSet,
      one: `isn't set in ${from}`,
      many: `aren't set in ${from}`,
    },
    skipped.unreadable > 0 && {
      count: skipped.unreadable,
      one: `can't be read in ${from}`,
      many: `can't be read in ${from}`,
    },
    skipped.matching > 0 && {
      count: skipped.matching,
      one: `already matches ${to}`,
      many: `already match ${to}`,
    },
  ].filter((reason) => reason !== false);
  const head = `${total} ${keysLabel(total)} ${total === 1 ? "is" : "are"} skipped: `;
  if (reasons.length === 1) {
    const reason = reasons[0]!;
    return `${head}${total === 1 ? `it ${reason.one}` : `they ${reason.many}`}.`;
  }
  return `${head}${reasons
    .map((reason) => `${reason.count} ${reason.count === 1 ? reason.one : reason.many}`)
    .join(", ")}.`;
}

/** The rows skipped because they're empty and the organization doesn't allow empty values. */
export function copyEmptySkippedSentence(count: number): string | undefined {
  if (count === 0) {
    return undefined;
  }
  return `${count} ${keysLabel(count)} ${count === 1 ? "is" : "are"} skipped: empty values aren't allowed in this organization.`;
}
