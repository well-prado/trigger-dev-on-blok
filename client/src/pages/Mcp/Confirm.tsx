// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
import McpConfirmConfirmationId from "~/routes/mcp.confirm.$confirmationId/route";

export default routePage("/mcp/confirm/:confirmationId", [
  { id: "routes/mcp.confirm.$confirmationId", key: "mcpConfirmConfirmationId", path: "/mcp/confirm/:confirmationId", component: McpConfirmConfirmationId },
]);
