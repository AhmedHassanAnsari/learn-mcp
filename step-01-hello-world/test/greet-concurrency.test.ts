import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const toolResultSchema = z.object({
  result: z.object({
    content: z.array(
      z.object({
        type: z.literal("text"),
        text: z.string(),
      }),
    ),
    structuredContent: z.object({
      greeting: z.string(),
    }),
  }),
});

function parseToolResult(body: string, contentType: string | null) {
  if (contentType?.includes("text/event-stream")) {
    const dataLine = body
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));

    if (!dataLine) {
      throw new Error(`Expected an SSE data line, received: ${body}`);
    }

    return toolResultSchema.parse(
      JSON.parse(dataLine.slice("data:".length).trim()),
    );
  }

  return toolResultSchema.parse(JSON.parse(body));
}

async function callGreet(name: string) {
  const response = await exports.default.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: `greet-${name}`,
      method: "tools/call",
      params: {
        name: "greet",
        arguments: { name },
      },
    }),
  });

  expect(response.status).toBe(200);

  return parseToolResult(
    await response.text(),
    response.headers.get("content-type"),
  );
}

describe("stateless MCP handler", () => {
  it("keeps 20 concurrent greet calls isolated", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `Learner ${index + 1}`,
    );

    const results = await Promise.all(names.map((name) => callGreet(name)));
    const greetings = results.map(
      (response) => response.result.structuredContent.greeting,
    );

    expect(greetings).toEqual(
      names.map((name) => `Hello, ${name}! Welcome from Stockroom.`),
    );
    expect(new Set(greetings).size).toBe(names.length);

    results.forEach((response) => {
      expect(response.result.content[0]?.text).toBe(
        response.result.structuredContent.greeting,
      );
    });
  });
});
