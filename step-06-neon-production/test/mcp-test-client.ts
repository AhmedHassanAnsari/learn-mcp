import { exports } from "cloudflare:workers";
import { expect } from "vitest";
import { z } from "zod";

const MCP_URL = "https://example.com/mcp";

const rpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

const toolResultSchema = z.object({
  content: z.array(
    z.object({
      type: z.literal("text"),
      text: z.string(),
    }),
  ),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});

const toolListSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      inputSchema: z.object({
        type: z.literal("object"),
        properties: z.record(z.string(), z.unknown()).optional(),
        required: z.array(z.string()).optional(),
      }),
      outputSchema: z
        .object({
          type: z.literal("object"),
          properties: z.record(z.string(), z.unknown()).optional(),
          required: z.array(z.string()).optional(),
        })
        .optional(),
      annotations: z
        .object({
          readOnlyHint: z.boolean().optional(),
          destructiveHint: z.boolean().optional(),
          idempotentHint: z.boolean().optional(),
          openWorldHint: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
});

export type ToolResult = z.infer<typeof toolResultSchema>;
export type Tool = z.infer<typeof toolListSchema>["tools"][number];

function parseBody(body: string, contentType: string | null): unknown {
  if (contentType?.includes("text/event-stream")) {
    const dataLine = body
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));

    if (!dataLine) {
      throw new Error(`Expected an SSE data line, received: ${body}`);
    }

    return JSON.parse(dataLine.slice("data:".length).trim());
  }

  return JSON.parse(body);
}

export type TestIdentity = { userId: string; orgId?: string; role?: "admin" | "member" };

export async function rpc(method: string, params: unknown, identity?: TestIdentity): Promise<unknown> {
  // The Workers test runtime provides the module's default export here, but
  // the generic `cloudflare:workers` type only describes named exports.
  const worker = exports as unknown as {
    default: { fetch(request: Request): Promise<Response> };
  };
  const paramsRecord = typeof params === "object" && params !== null
    ? params as Record<string, unknown>
    : {};
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": method,
  };
  if (typeof paramsRecord.name === "string") headers["mcp-name"] = paramsRecord.name;
  else if (typeof paramsRecord.uri === "string") headers["mcp-name"] = paramsRecord.uri;
  if (identity) {
    headers["x-test-user"] = identity.userId;
    if (identity.orgId) headers["x-test-org"] = identity.orgId;
    if (identity.role) headers["x-test-role"] = identity.role;
  }

  const response = await worker.default.fetch(new Request(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `${method}-${crypto.randomUUID()}`,
      method,
      params: {
        ...paramsRecord,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  }));

  expect(response.status, await response.clone().text()).toBe(200);

  const parsed = rpcResponseSchema.parse(
    parseBody(await response.text(), response.headers.get("content-type")),
  );

  expect(parsed.error).toBeUndefined();

  return parsed.result;
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  identity?: TestIdentity,
): Promise<ToolResult> {
  return toolResultSchema.parse(
    await rpc("tools/call", { name, arguments: args }, identity),
  );
}

export async function listTools(): Promise<Tool[]> {
  return toolListSchema.parse(await rpc("tools/list", {})).tools;
}
