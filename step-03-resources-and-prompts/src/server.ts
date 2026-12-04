import { env } from "cloudflare:workers";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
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

const listNotesOutputSchemaBase = z.object({
  notes: z.array(noteSchema),
  nextCursor: z.string().nullable(),
});
type JsonSchemaOptions = Parameters<
  typeof listNotesOutputSchemaBase["~standard"]["jsonSchema"]["output"]
>[0];

function listNotesJsonSchema(options: JsonSchemaOptions): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(listNotesOutputSchemaBase, {
    target: options.target as "draft-2020-12" | "draft-07" | "draft-4" | "openapi-3.0",
  });
  const properties = jsonSchema.properties as Record<string, unknown>;
  // Zod compacts string-or-null into a type array; keep the same contract in a
  // form accepted by clients that only support one type per schema branch.
  properties.nextCursor = {
    anyOf: [{ type: "string" }, { type: "null" }],
  };
  return jsonSchema;
}

// Preserve Zod validation while giving MCP clients a portable JSON Schema.
const listNotesOutputSchema = {
  "~standard": {
    ...listNotesOutputSchemaBase["~standard"],
    jsonSchema: {
      input: listNotesJsonSchema,
      output: listNotesJsonSchema,
    },
  },
} as typeof listNotesOutputSchemaBase;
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

type NotifyResourceListChanged = () => void;

async function readNoteById(id: string): Promise<z.infer<typeof noteSchema> | null> {
  for (const category of noteCategorySchema.options) {
    const raw = await env.NOTES.get(noteKey(category, id));
    if (raw) return noteSchema.parse(JSON.parse(raw));
  }
  return null;
}

async function listAllNotes(): Promise<z.infer<typeof noteSchema>[]> {
  const notes: z.infer<typeof noteSchema>[] = [];
  let cursor: string | undefined;

  do {
    const page = await env.NOTES.list({ prefix: "note:", limit: 1000, cursor });
    const pageNotes = await Promise.all(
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
    notes.push(...pageNotes.filter((note): note is z.infer<typeof noteSchema> => note !== null));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  return notes;
}

export function createServer(
  onResourceListChanged: NotifyResourceListChanged = () => {},
): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.1.0",
  }, {
    capabilities: { resources: { listChanged: true } },
  });

  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      list: async () => ({
        resources: (await listAllNotes()).map((note) => ({
          uri: `note://${note.id}`,
          name: note.title,
          description: `Stockroom ${note.category} note created ${note.createdAt}`,
          mimeType: "text/plain",
        })),
      }),
    }),
    {
      title: "Stockroom account note",
      description: "Read one saved Stockroom account note by its UUID.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const noteId = Array.isArray(id) ? id[0] : id;
      if (!noteId) throw new Error("A note UUID is required in the resource URI.");
      const note = await readNoteById(noteId);
      if (!note) throw new Error(`Note ${noteId} was not found.`);
      return {
        contents: [{ uri: uri.href, mimeType: "text/plain", text: `${note.title}\n\n${note.body}` }],
      };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Stockroom notes",
      description: "Summarize the saved account notes, optionally focusing on one category tag.",
      argsSchema: z.object({
        tag: z.string().trim().min(1).max(40).optional().describe("Optional note category or topic to focus on."),
      }),
    },
    ({ tag }) => ({
      messages: [{
        role: "user",
        content: {
          type: "text",
          text: [
            "Summarize the relevant Stockroom account notes. Use list_notes to discover notes and note resources to read their full text; do not invent details.",
            tag ? `Focus on notes matching this tag or category: ${tag}.` : "Cover all available notes.",
            "Organize the summary into key account facts, decisions or requests, and follow-up actions. Identify which note supports each point when possible, and call out uncertainty or missing information.",
          ].join("\n\n"),
        },
      }],
    }),
  );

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
      const noteSummary = result.notes.length
        ? result.notes
            .map((note) => `- ${note.title} (${note.category}) — ID: ${note.id}`)
            .join("\n")
        : "No notes on this page.";
      const pageSummary = result.nextCursor
        ? `\nNext page cursor: ${result.nextCursor}`
        : "\nNo more notes.";

      return {
        content: [
          {
            type: "text",
            text: `Found ${result.notes.length} note(s):\n${noteSummary}${pageSummary}`,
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
      onResourceListChanged();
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
          onResourceListChanged();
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
