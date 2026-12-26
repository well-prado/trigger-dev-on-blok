// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import MfaVerify, { meta as metaMfaVerify } from "~/routes/mfa.verify/route";

export default routePage("/mfa/verify", [
  { id: "routes/mfa.verify", key: "mfaVerify", path: "/mfa/verify", component: MfaVerify, meta: metaMfaVerify },
]);
