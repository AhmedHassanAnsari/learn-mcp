import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Intentionally poor example for comparison only. Do not register it in the
// live Worker: it is vague, accepts underspecified input, and gives no useful result.
export function registerBadSaveTool(server: McpServer): void {
  server.registerTool(
    "save",
    {
      inputSchema: z.object({
        text: z.string().optional(),
        kind: z.string().optional(),
      }),
    },
    async () => ({
      content: [{ type: "text", text: "Done." }],
    }),
  );
}
