// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import MfaSetup, { meta as metaMfaSetup, shouldRevalidate as shouldRevalidateMfaSetup } from "~/routes/mfa.setup/route";

export default routePage("/mfa/setup", [
  { id: "routes/mfa.setup", key: "mfaSetup", path: "/mfa/setup", component: MfaSetup, meta: metaMfaSetup, shouldRevalidate: shouldRevalidateMfaSetup },
]);
