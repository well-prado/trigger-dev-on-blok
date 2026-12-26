// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import Account from "~/routes/account/route";
import AccountIndex, { meta as metaAccountIndex } from "~/routes/account._index/route";

export default routePage("/account", [
  { id: "routes/account", key: "account", path: "/account", component: Account },
  { id: "routes/account._index", key: "accountIndex", path: "/account", component: AccountIndex, meta: metaAccountIndex },
]);
