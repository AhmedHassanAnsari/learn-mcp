import { describe, expect, it } from "vitest";

import { callTool } from "./mcp-test-client";

describe("stateless MCP handler", () => {
  it("keeps 20 concurrent greet calls isolated", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `Learner ${index + 1}`,
    );

    const results = await Promise.all(
      names.map((name) => callTool("greet", { name })),
    );
    const greetings = results.map(
      (response) => response.structuredContent?.greeting,
    );

    expect(greetings).toEqual(
      names.map((name) => `Hello, ${name}! Welcome from Stockroom.`),
    );
    expect(new Set(greetings).size).toBe(names.length);

    results.forEach((response) => {
      expect(response.content[0]?.text).toBe(
        response.structuredContent?.greeting,
      );
    });
  });
});
