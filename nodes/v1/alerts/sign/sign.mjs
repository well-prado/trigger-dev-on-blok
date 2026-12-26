import { createHmac } from "node:crypto";

export default ({ body, secret }) => ({ signature: createHmac("sha256", secret).update(body).digest("hex") });
