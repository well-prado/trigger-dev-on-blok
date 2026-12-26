// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import Account from "~/routes/account/route";
import AccountSecurity, { meta as metaAccountSecurity } from "~/routes/account.security/route";

export default routePage("/account/security", [
  { id: "routes/account", key: "account", path: "/account", component: Account },
  { id: "routes/account.security", key: "accountSecurity", path: "/account/security", component: AccountSecurity, meta: metaAccountSecurity },
]);
