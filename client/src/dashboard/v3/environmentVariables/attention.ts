// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/attention.ts.
import { z } from "zod";

// The needs-attention page: one environment's keys that are empty, missing, changed recently or
// could be replaced with OIDC.

export const ATTENTION_KINDS = ["empty", "missing", "recent", "oidc"] as const;

/**
 * `empty`: values that are empty or only whitespace (secrets included). `missing`: keys set in
 * another root environment (Dev, Staging, Prod) but not in this one. `recent`: values updated in
 * the last `RECENT_ATTENTION_WINDOW_MS`. `oidc`: keys an OIDC setup could replace (deployed
 * environments only).
 */
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** The search param for the picked kind. Without one the page lists every kind. */
export const ATTENTION_KIND_PARAM = "kind";

/** The kinds a team can ignore. "Changed recently" clears itself after a day. */
export const IGNORABLE_ATTENTION_KINDS = ["empty", "missing", "oidc"] as const;

export type IgnorableAttentionKind = (typeof IGNORABLE_ATTENTION_KINDS)[number];

export function isIgnorableAttentionKind(kind: AttentionKind): kind is IgnorableAttentionKind {
  return (IGNORABLE_ATTENTION_KINDS as readonly string[]).includes(kind);
}

/** The page's last tab: the reasons the team ignored, which the other tabs leave out. */
export const IGNORED_ATTENTION_VIEW = "ignored";

/** What the page lists: one kind, or the ignored reasons. */
export type AttentionView = AttentionKind | typeof IGNORED_ATTENTION_VIEW;

export function parseAttentionKind(value: unknown): AttentionView | undefined {
  return value === IGNORED_ATTENTION_VIEW
    ? IGNORED_ATTENTION_VIEW
    : ATTENTION_KINDS.find((kind) => kind === value);
}

/** One reason of one key in one environment, as an ignore or undo request names it. */
export const AttentionIgnoreItem = z.object({
  variableId: z.string().min(1),
  environmentId: z.string().min(1),
  reason: z.enum(IGNORABLE_ATTENTION_KINDS),
});

export type AttentionIgnoreItem = z.infer<typeof AttentionIgnoreItem>;

// `env` picks the environment. `env` and `branch` are also the list's filter, kept for the way
// back to it.
const ATTENTION_VIEW_SEARCH_PARAMS = ["env", "branch", ATTENTION_KIND_PARAM, "search", "page"];

/** The page's own search params from a URL, as a query string ("?..." or ""). */
export function attentionViewSearch(
  url: string | URL | URLSearchParams,
  alsoKeep: string[] = []
): string {
  const searchParams = url instanceof URLSearchParams ? url : new URL(url).searchParams;
  const kept = new URLSearchParams();
  for (const name of [...ATTENTION_VIEW_SEARCH_PARAMS, ...alsoKeep]) {
    for (const value of searchParams.getAll(name)) {
      if (value) {
        kept.append(name, value);
      }
    }
  }
  const search = kept.toString();
  return search ? `?${search}` : "";
}

const ATTENTION_PATH = /^(.*\/environment-variables\/attention)(?:\/|$)/;

/** The page's path when `pathname` is the page or a route under it (its key panel). */
export function attentionPagePath(pathname: string): string | undefined {
  return ATTENTION_PATH.exec(pathname)?.[1];
}
