import { describe, expect, it } from "vitest";
import { listTools } from "./mcp-test-client";

describe("step 05 replaces the notes primitives with sales tools", () => {
  it("does not publish the step 02–04 notes tools", async () => {
    const tools = await listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).not.toContain("list_notes");
    expect(names).not.toContain("get_note");
    expect(names).not.toContain("create_note");
    expect(names).not.toContain("delete_note");
    expect(names).toContain("answer_business_question");
  });
});
