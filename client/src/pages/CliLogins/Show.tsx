// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import AccountAuthorizationCodeAuthorizationCode, { meta as metaAccountAuthorizationCodeAuthorizationCode } from "~/routes/account_.authorization-code.$authorizationCode/route";

export default routePage("/account/authorization-code/:authorizationCode", [
  { id: "routes/account_.authorization-code.$authorizationCode", key: "accountAuthorizationCodeAuthorizationCode", path: "/account/authorization-code/:authorizationCode", component: AccountAuthorizationCodeAuthorizationCode, meta: metaAccountAuthorizationCodeAuthorizationCode },
]);
