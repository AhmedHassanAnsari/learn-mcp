import { describe, expect, it } from "vitest";

import { callTool } from "./mcp-test-client";

describe("stateless MCP handler", () => {
  it("creates distinct notes across concurrent requests", async () => {
    const titles = Array.from({ length: 20 }, (_, index) => `Concurrent note ${index + 1}`);
    const results = await Promise.all(
      titles.map((title) =>
        callTool("create_note", {
          title,
          body: "Created during the concurrency test.",
          category: "general",
        }),
      ),
    );
    const notes = results.map((result) => result.structuredContent?.note as { id: string; title: string });

    expect(new Set(notes.map((note) => note.id)).size).toBe(titles.length);
    expect(notes.map((note) => note.title)).toEqual(titles);

    await Promise.all(notes.map((note) => callTool("delete_note", { id: note.id })));
  }, 15_000);
});
