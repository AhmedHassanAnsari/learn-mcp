import { createMcpHandler } from "agents/mcp/server";

import { createServer } from "./server";

// Built once when the Worker starts. It holds no request data: for every
// request the handler calls createServer, which builds a fresh McpServer.
const mcpHandler = createMcpHandler(
  () => createServer(() => mcpHandler.notify.resourcesChanged()),
  {
    route: "/mcp",
  },
);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return mcpHandler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
