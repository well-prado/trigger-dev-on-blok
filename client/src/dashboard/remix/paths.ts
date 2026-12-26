import { PATHS } from "../../pages/paths.gen";

/** The parameters of a path under a pattern like `/orgs/:slug`, or null when it is not under it. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const want = pattern.split("/").filter(Boolean);
  const have = pathname.split("/").filter(Boolean);
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(have[i]!);
    else if (part !== have[i]) return null;
  }
  return params;
}

/** The pattern of the page a path opens: the one with the most fixed parts. */
export function pageOf(pathname: string): string | undefined {
  const fixed = (p: string) => p.split("/").filter((x) => x && !x.startsWith(":")).length;
  return PATHS.filter((p) => matchPath(p, pathname)).sort((a, b) => fixed(b) - fixed(a))[0];
}
