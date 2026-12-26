// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import ConfirmBasicDetails, { meta as metaConfirmBasicDetails } from "~/routes/confirm-basic-details";

export default routePage("/confirm-basic-details", [
  { id: "routes/confirm-basic-details", key: "confirmBasicDetails", path: "/confirm-basic-details", component: ConfirmBasicDetails, meta: metaConfirmBasicDetails },
]);
