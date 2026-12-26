// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import LoginMagic, { meta as metaLoginMagic, shouldRevalidate as shouldRevalidateLoginMagic } from "~/routes/login.magic/route";

export default routePage("/login/magic", [
  { id: "routes/login.magic", key: "loginMagic", path: "/login/magic", component: LoginMagic, meta: metaLoginMagic, shouldRevalidate: shouldRevalidateLoginMagic },
]);
