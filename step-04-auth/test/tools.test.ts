import { describe, expect, it } from "vitest";

import { callTool, listTools } from "./mcp-test-client";

describe("notes tools", () => {
  it("publishes clearly described notes and company tools with appropriate schemas and annotations", async () => {
    const tools = await listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      "list_notes",
      "get_note",
      "create_note",
      "delete_note",
      "list_company_members",
    ]);

    for (const tool of tools) {
      expect(tool.description?.length ?? 0, `${tool.name} should have a description`).toBeGreaterThan(0);
      expect(tool.title?.length ?? 0).toBeGreaterThan(0);
      expect(tool.outputSchema?.type).toBe("object");
    }

    const list = tools.find((tool) => tool.name === "list_notes");
    expect(list?.annotations?.readOnlyHint).toBe(true);
    expect(list?.outputSchema?.properties?.nextCursor).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
    expect(list?.inputSchema.properties?.limit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 100,
    });

    const get = tools.find((tool) => tool.name === "get_note");
    expect(get?.annotations?.readOnlyHint).toBe(true);
    expect(get?.inputSchema.required).toEqual(["id"]);
    expect(get?.inputSchema.properties?.id).toMatchObject({
      type: "string",
      format: "uuid",
    });

    const create = tools.find((tool) => tool.name === "create_note");
    expect(create?.annotations?.readOnlyHint).toBe(false);
    expect(create?.inputSchema.required).toEqual(["title", "body", "category"]);
    expect(create?.inputSchema.properties?.title).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: 120,
    });
    expect(create?.inputSchema.properties?.body).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: 2000,
    });
    expect(create?.inputSchema.properties?.category).toMatchObject({
      enum: ["call", "follow_up", "pricing", "general"],
    });

    const remove = tools.find((tool) => tool.name === "delete_note");
    expect(remove?.annotations?.destructiveHint).toBe(true);
    expect(remove?.annotations?.readOnlyHint).toBe(false);
  });

  it("creates, lists, retrieves, and deletes a note with structured and text results", async () => {
    const created = await callTool("create_note", {
      title: "Karachi Foods pricing request",
      body: "Ali asked for a price list on Friday.",
      category: "pricing",
    });
    const note = created.structuredContent?.note as {
      id: string;
      title: string;
      body: string;
      category: string;
    };

    expect(created.isError).toBeUndefined();
    expect(note).toMatchObject({
      title: "Karachi Foods pricing request",
      body: "Ali asked for a price list on Friday.",
      category: "pricing",
    });
    expect(created.content[0]?.text).toContain(note.id);

    const listed = await callTool("list_notes", { category: "pricing", limit: 100 });
    expect(listed.isError).toBeUndefined();
    expect(listed.structuredContent?.notes).toContainEqual(note);
    expect(listed.content[0]?.text).toContain(note.title);
    expect(listed.content[0]?.text).toContain(note.category);
    expect(listed.content[0]?.text).toContain(note.id);

    const retrieved = await callTool("get_note", { id: note.id });
    expect(retrieved.isError).toBeUndefined();
    expect(retrieved.structuredContent?.note).toEqual(note);
    expect(retrieved.content[0]?.text).toContain(note.title);

    const deleted = await callTool("delete_note", { id: note.id });
    expect(deleted.isError).toBeUndefined();
    expect(deleted.structuredContent).toEqual({ id: note.id, deleted: true });
    expect(deleted.content[0]?.text).toContain("Deleted note");

    const missing = await callTool("get_note", { id: note.id });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain("was not found");
    expect(missing.content[0]?.text).toContain("list_notes");
  });

  it("returns recoverable errors for invalid input and missing notes", async () => {
    const invalidTitle = await callTool("create_note", {
      title: "   ",
      body: "Some details",
      category: "general",
    });
    expect(invalidTitle.isError).toBe(true);
    expect(invalidTitle.content[0]?.text).toContain("Title cannot be empty");

    const invalidCategory = await callTool("create_note", {
      title: "A note",
      body: "Some details",
      category: "other",
    });
    expect(invalidCategory.isError).toBe(true);
    expect(invalidCategory.content[0]?.text).toContain("call, follow_up, pricing, or general");

    const invalidId = await callTool("get_note", { id: "not-a-uuid" });
    expect(invalidId.isError).toBe(true);
    expect(invalidId.content[0]?.text).toContain("valid UUID");

    const missing = await callTool("delete_note", {
      id: "00000000-0000-4000-8000-000000000000",
    });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain("was not found");
    expect(missing.content[0]?.text).toContain("list_notes");
  });

  it("does not let one user read another user's note", async () => {
    const created = await callTool("create_note", {
      title: "Private account note",
      body: "Only its owner should read this.",
      category: "general",
    }, { userId: "notes-owner" });
    const note = created.structuredContent?.note as { id: string };

    const otherUserRead = await callTool("get_note", { id: note.id }, { userId: "different-user" });
    expect(otherUserRead.isError).toBe(true);
    expect(otherUserRead.content[0]?.text).toContain("was not found");
  });

  it("returns a 403-style error when a member calls the admin tool", async () => {
    const result = await callTool("list_company_members", {}, {
      userId: "regular-member",
      role: "member",
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("403 Forbidden");
    expect(result.content[0]?.text).toContain("only a company admin");
  });
});
