import { describe, expect, it } from "vitest";
import { callTool, rpc } from "./mcp-test-client";

describe("notes resources and prompt", () => {
  it("lists notes as resources and reads a note by its URI", async () => {
    const created = await callTool("create_note", {
      title: "Resource test note",
      body: "Customer asked for a revised quote next week.",
      category: "pricing",
    });
    const note = created.structuredContent?.note as { id: string; title: string };

    const listed = await rpc("resources/list", {});
    expect(listed).toMatchObject({
      resources: [expect.objectContaining({ uri: `note://${note.id}`, name: note.title })],
    });

    const read = await rpc("resources/read", { uri: `note://${note.id}` });
    expect(read).toMatchObject({
      contents: [expect.objectContaining({
        uri: `note://${note.id}`,
        mimeType: "text/plain",
        text: "Resource test note\n\nCustomer asked for a revised quote next week.",
      })],
    });

    await callTool("delete_note", { id: note.id });
  });

  it("offers summarize_notes with and without an optional tag", async () => {
    const listed = await rpc("prompts/list", {});
    expect(listed).toMatchObject({
      prompts: [expect.objectContaining({ name: "summarize_notes" })],
    });

    const allNotesPrompt = await rpc("prompts/get", { name: "summarize_notes", arguments: {} });
    expect(JSON.stringify(allNotesPrompt)).toContain("Cover all available notes.");
    expect(JSON.stringify(allNotesPrompt)).toContain("list_notes");

    const taggedPrompt = await rpc("prompts/get", {
      name: "summarize_notes",
      arguments: { tag: "pricing" },
    });
    expect(JSON.stringify(taggedPrompt)).toContain("Focus on notes matching this tag or category: pricing.");
  });
});
