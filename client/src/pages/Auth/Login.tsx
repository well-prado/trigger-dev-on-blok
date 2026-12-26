// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import LoginIndex, { meta as metaLoginIndex, shouldRevalidate as shouldRevalidateLoginIndex } from "~/routes/login._index/route";

export default routePage("/login", [
  { id: "routes/login._index", key: "loginIndex", path: "/login", component: LoginIndex, meta: metaLoginIndex, shouldRevalidate: shouldRevalidateLoginIndex },
]);
