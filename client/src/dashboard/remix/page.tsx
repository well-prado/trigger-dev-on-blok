// A page of the dashboard: its routes nested one in the other, as Remix nests them, inside what every page has. It is an
// Inertia layout, so going from a list to one of its items keeps the list, the menu and what was typed in them.
import { Head, usePage } from "@inertiajs/react";
import { useEffect, type ReactNode } from "react";
import { AppRoot } from "~/root";
import { PageContext, RouteContext, current, useMatches, useParams, type PageDefinition, type RouteModule } from ".";

function Title({ routes }: { routes: RouteModule[] }) {
  const matches = useMatches();
  const params = useParams();
  for (let i = routes.length - 1; i >= 0; i -= 1) {
    const { meta, id } = routes[i]!;
    if (!meta) continue;
    const said = meta({ data: matches.find((m) => m.id === id)?.data, params, matches });
    return <Head title={typeof said === "string" ? said : said.find((d) => d.title)?.title} />;
  }
  return null;
}

function Page({ definition }: { definition: PageDefinition; children?: ReactNode }) {
  const { props, url, version } = usePage();
  current.page = definition;
  current.props = props;
  current.version = version ?? "";
  useEffect(() => {
    current.url = url;
  }, [url]);
  const nested = definition.routes.reduceRight<ReactNode>((outlet, route, index) => {
    const Component = route.component;
    return (
      <RouteContext.Provider value={{ index, outlet }}>
        <Component />
      </RouteContext.Provider>
    );
  }, null);
  return (
    <PageContext.Provider value={definition}>
      <Title routes={definition.routes} />
      <AppRoot>{nested}</AppRoot>
    </PageContext.Provider>
  );
}

export function routePage(path: string, routes: RouteModule[]) {
  const Shown = () => null;
  Shown.layout = [[Page, { definition: { path, routes } }]];
  return Shown;
}
