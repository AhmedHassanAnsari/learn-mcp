import { createMcpHandler } from "agents/mcp/server";

import { createServer } from "./server";

const mcpHandler = createMcpHandler(createServer, {
  route: "/mcp",
});

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return mcpHandler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
