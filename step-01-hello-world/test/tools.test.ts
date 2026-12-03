import { describe, expect, it } from "vitest";

import { callTool, listTools } from "./mcp-test-client";

describe("tools", () => {
  it("lists greet and get_time as read-only tools with bounded inputs", async () => {
    const tools = await listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["greet", "get_time"]);

    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(0);
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.openWorldHint).toBe(false);
    }

    const greet = tools.find((tool) => tool.name === "greet");

    expect(greet?.inputSchema.required).toEqual(["name"]);
    expect(greet?.inputSchema.properties?.name).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: 80,
    });

    const getTime = tools.find((tool) => tool.name === "get_time");

    expect(getTime?.inputSchema.required).toBeUndefined();
    expect(getTime?.inputSchema.properties?.timezone).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: 64,
    });
  });

  it("greets the requested person and mirrors it in the text content", async () => {
    const result = await callTool("greet", { name: "Ada Lovelace" });
    const expected = "Hello, Ada Lovelace! Welcome from Stockroom.";

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ greeting: expected });
    expect(result.content[0]?.text).toBe(expected);
  });

  it("rejects an empty or overlong name with a recoverable error", async () => {
    const empty = await callTool("greet", { name: "   " });

    expect(empty.isError).toBe(true);
    expect(empty.content[0]?.text).toContain("Input validation error");

    const tooLong = await callTool("greet", { name: "a".repeat(81) });

    expect(tooLong.isError).toBe(true);
    expect(tooLong.content[0]?.text).toContain("Input validation error");
  });

  it("returns the current time in UTC by default", async () => {
    const before = Date.now();
    const result = await callTool("get_time", {});
    const after = Date.now();

    expect(result.isError).toBeUndefined();

    const { iso, timeZone, formatted } = result.structuredContent as {
      iso: string;
      timeZone: string;
      formatted: string;
    };

    expect(timeZone).toBe("UTC");
    expect(Date.parse(iso)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(iso)).toBeLessThanOrEqual(after);
    expect(formatted).toContain("UTC");
    expect(result.content[0]?.text).toBe(formatted);
  });

  it("returns the time in a requested IANA time zone", async () => {
    const result = await callTool("get_time", { timezone: "Asia/Karachi" });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.timeZone).toBe("Asia/Karachi");
    expect(result.content[0]?.text).toBe(result.structuredContent?.formatted);
  });

  it("returns a helpful error for an unknown time zone", async () => {
    const result = await callTool("get_time", { timezone: "Not/AZone" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Unknown time zone "Not/AZone"');
    expect(result.content[0]?.text).toContain("Asia/Karachi");
  });
});
