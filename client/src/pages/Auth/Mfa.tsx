// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import LoginMfa, { meta as metaLoginMfa } from "~/routes/login.mfa/route";

export default routePage("/login/mfa", [
  { id: "routes/login.mfa", key: "loginMfa", path: "/login/mfa", component: LoginMfa, meta: metaLoginMfa },
]);
