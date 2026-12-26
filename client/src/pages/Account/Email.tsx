// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import Account from "~/routes/account/route";
import AccountEmailConfirm from "~/routes/account.email.confirm";

export default routePage("/account/email/confirm", [
  { id: "routes/account", key: "account", path: "/account", component: Account },
  { id: "routes/account.email.confirm", key: "accountEmailConfirm", path: "/account/email/confirm", component: AccountEmailConfirm },
]);
