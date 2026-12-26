// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import Invites, { meta as metaInvites } from "~/routes/invites";

export default routePage("/invites", [
  { id: "routes/invites", key: "invites", path: "/invites", component: Invites, meta: metaInvites },
]);
