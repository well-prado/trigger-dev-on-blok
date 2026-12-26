import type { MetaFunction, UseDataFunctionReturn } from "~/remix";

const APP_NAME = "trigger-on-blok";
type Segments = string | string[] | undefined;

/** A page's tab title: what it shows, most specific first, then the organization when it is on one's own pages. */
export function pageMeta<T = unknown>(page: Segments | ((args: { data: UseDataFunctionReturn<T> | undefined; params: Record<string, string | undefined> }) => Segments)): MetaFunction {
  return ({ data, params, matches }) => {
    let segments: Segments;
    try {
      segments = typeof page === "function" ? page({ data, params }) : page;
    } catch {
      // The data of a page that could not be read.
    }
    const organization = params.projectParam ? undefined : (matches.find((m) => m.id === "routes/_app.orgs.$organizationSlug")?.data as any)?.organization?.title;
    return [segments, organization, APP_NAME].flat().filter(Boolean).join(" | ");
  };
}
