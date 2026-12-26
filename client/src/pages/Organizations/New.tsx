// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import App, { shouldRevalidate as shouldRevalidateApp } from "~/routes/_app/route";
import AppOrgsNew, { meta as metaAppOrgsNew } from "~/routes/_app.orgs.new/route";

export default routePage("/orgs/new", [
  { id: "routes/_app", key: "app", path: "/", component: App, shouldRevalidate: shouldRevalidateApp },
  { id: "routes/_app.orgs.new", key: "appOrgsNew", path: "/orgs/new", component: AppOrgsNew, meta: metaAppOrgsNew },
]);
