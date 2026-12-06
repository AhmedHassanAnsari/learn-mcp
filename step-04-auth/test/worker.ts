import { createMcpHandler } from "agents/mcp/server";

import { createServer } from "../src/server";

const handler = createMcpHandler(
  ({ authInfo }) => {
    const extra = authInfo?.extra ?? {};
    const role = extra.role === "member" ? "member" : "admin";
    return createServer(() => {}, {
      userId: typeof extra.sub === "string" ? extra.sub : "test-user",
      orgId: typeof extra.orgId === "string" ? extra.orgId : "test-org",
      role,
    });
  },
  { route: "/mcp", legacy: "reject" },
);

export default {
  fetch(request: Request) {
    const userId = request.headers.get("x-test-user") ?? "test-user";
    const orgId = request.headers.get("x-test-org") ?? "test-org";
    const roleHeader = request.headers.get("x-test-role");
    const role = roleHeader === "member" ? "member" : "admin";
    return handler.fetch(request, {
      authInfo: {
        token: "test-token",
        clientId: "step-04-tests",
        scopes: ["mcp:tools"],
        extra: { sub: userId, orgId, role },
      },
    });
  },
};
