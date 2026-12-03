import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const noteCategorySchema = z.enum(["call", "follow_up", "pricing", "general"], {
  error: "Choose one of: call, follow_up, pricing, or general.",
});

const noteSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(2000),
  category: noteCategorySchema,
  createdAt: z.string().datetime(),
});

const listNotesOutputSchema = z.object({
  notes: z.array(noteSchema),
  nextCursor: z.string().nullable(),
});
const getNoteOutputSchema = z.object({ note: noteSchema });
const createNoteOutputSchema = z.object({ note: noteSchema });
const deleteNoteOutputSchema = z.object({ id: z.string().uuid(), deleted: z.boolean() });

function noteKey(category: z.infer<typeof noteCategorySchema>, id: string): string {
  return `note:${category}:${id}`;
}

function noteNotFoundError(id: string) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `Note ${id} was not found. Use list_notes to see available notes.`,
      },
    ],
  };
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.1.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List account notes",
      description:
        "List Stockroom account notes, optionally filtered by category. Use when the user asks to see, browse, or find their saved notes. Returns up to the requested limit and a cursor for the next page; use get_note when the user asks for one specific note.",
      inputSchema: z.object({
        category: noteCategorySchema
          .optional()
          .describe("Optional category filter: call, follow_up, pricing, or general."),
        limit: z
          .number()
          .int()
          .min(1, "Limit must be at least 1.")
          .max(100, "Limit cannot exceed 100.")
          .default(20)
          .describe("Maximum notes to return on this page (1–100)."),
        cursor: z
          .string()
          .min(1, "Cursor cannot be empty.")
          .max(2048, "Cursor is too long; use the cursor returned by list_notes.")
          .optional()
          .describe("Cursor returned by the previous page; omit for the first page."),
      }),
      outputSchema: listNotesOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ category, limit, cursor }) => {
      const prefix = category ? `note:${category}:` : "note:";
      const page = await env.NOTES.list({ prefix, limit, cursor });
      const notes = await Promise.all(
        page.keys.map(async ({ name }) => {
          const raw = await env.NOTES.get(name);
          if (!raw) return null;

          try {
            return noteSchema.parse(JSON.parse(raw));
          } catch {
            return null;
          }
        }),
      );
      const result = {
        notes: notes.filter(
          (note): note is z.infer<typeof noteSchema> => note !== null,
        ),
        nextCursor: page.list_complete ? null : page.cursor,
      };

      return {
        content: [
          {
            type: "text",
            text: `Found ${result.notes.length} note(s).${result.nextCursor ? " More notes are available." : ""}`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get one account note",
      description:
        "Retrieve one saved Stockroom account note by its note ID. Use when the user asks to read or inspect a particular note; use list_notes to find notes when no ID is known.",
      inputSchema: z.object({
        id: z
          .string()
          .uuid("Note ID must be a valid UUID. Use list_notes to find an available note ID.")
          .describe("The UUID of the note to retrieve, usually from list_notes."),
      }),
      outputSchema: getNoteOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const categories = noteCategorySchema.options;
      for (const category of categories) {
        const raw = await env.NOTES.get(noteKey(category, id));
        if (raw) {
          const note = noteSchema.parse(JSON.parse(raw));
          return {
            content: [{ type: "text", text: `${note.title}: ${note.body}` }],
            structuredContent: { note },
          };
        }
      }
      return noteNotFoundError(id);
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create an account note",
      description:
        "Save a new note for a Stockroom customer account, such as a sales call summary, follow-up, or pricing request. Use when the user asks to remember or record new information. This creates a separate note; use delete_note to remove one.",
      inputSchema: z.object({
        title: z
          .string()
          .trim()
          .min(1, "Title cannot be empty. Provide a short title.")
          .max(120, "Title cannot exceed 120 characters; shorten it and retry.")
          .describe("Short note title (1–120 characters)."),
        body: z
          .string()
          .trim()
          .min(1, "Note details cannot be empty. Provide the information to save.")
          .max(2000, "Note details cannot exceed 2,000 characters; shorten them and retry.")
          .describe("Note details (1–2,000 characters)."),
        category: noteCategorySchema.describe(
          "Choose call for a conversation, follow_up for a next action, pricing for a price or quote request, or general for other account notes.",
        ),
      }),
      outputSchema: createNoteOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, body, category }) => {
      const note = noteSchema.parse({
        id: crypto.randomUUID(),
        title,
        body,
        category,
        createdAt: new Date().toISOString(),
      });
      await env.NOTES.put(noteKey(category, note.id), JSON.stringify(note));
      return {
        content: [
          { type: "text", text: `Created note “${note.title}” (ID: ${note.id}).` },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete an account note",
      description:
        "Permanently delete one saved Stockroom account note by its note ID. Use only when the user asks to remove a specific note; use list_notes first if its ID is unknown. This action cannot be undone.",
      inputSchema: z.object({
        id: z
          .string()
          .uuid("Note ID must be a valid UUID. Use list_notes to find an available note ID.")
          .describe("The UUID of the note to permanently delete, usually from list_notes."),
      }),
      outputSchema: deleteNoteOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      for (const category of noteCategorySchema.options) {
        const key = noteKey(category, id);
        if ((await env.NOTES.get(key)) !== null) {
          await env.NOTES.delete(key);
          return {
            content: [{ type: "text", text: `Deleted note ${id}.` }],
            structuredContent: { id, deleted: true },
          };
        }
      }
      return noteNotFoundError(id);
    },
  );

  return server;
}
