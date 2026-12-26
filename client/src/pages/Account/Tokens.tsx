// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import Account from "~/routes/account/route";
import AccountTokens, { meta as metaAccountTokens } from "~/routes/account.tokens/route";

export default routePage("/account/tokens", [
  { id: "routes/account", key: "account", path: "/account", component: Account },
  { id: "routes/account.tokens", key: "accountTokens", path: "/account/tokens", component: AccountTokens, meta: metaAccountTokens },
]);
