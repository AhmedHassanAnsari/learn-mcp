import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const greetingOutputSchema = z.object({
  greeting: z.string(),
});

const timeOutputSchema = z.object({
  iso: z.string(),
  timeZone: z.string(),
  formatted: z.string(),
});

export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet a person",
      description:
        "Use this tool when the user asks for a greeting or hello for a specific person. Pass the person's name exactly as the user wrote it. Do not use this tool for general conversation that does not name a person, or for checking the current time.",
      inputSchema: z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .describe("The name of the person to greet, exactly as the user wrote it."),
      }),
      outputSchema: greetingOutputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome from Stockroom.`;

      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        "Use this tool when the user asks for the current time or date, including in a named city or time zone. Provide an IANA time zone such as 'Asia/Karachi' or 'America/New_York'. Omit the timezone to use UTC. Do not use this tool for elapsed time, timers, or historical and future dates.",
      inputSchema: z.object({
        timezone: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .optional()
          .describe(
            "Optional IANA time zone name, for example 'Asia/Karachi' or 'America/New_York'. Omit to use UTC.",
          ),
      }),
      outputSchema: timeOutputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ timezone: timeZoneInput }) => {
      const now = new Date();
      const requestedTimeZone = timeZoneInput ?? "UTC";

      try {
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: requestedTimeZone,
          dateStyle: "full",
          timeStyle: "long",
        });
        const resolvedTimeZone =
          formatter.resolvedOptions().timeZone || requestedTimeZone;
        const formatted = formatter.format(now);

        return {
          content: [{ type: "text", text: formatted }],
          structuredContent: {
            iso: now.toISOString(),
            timeZone: resolvedTimeZone,
            formatted,
          },
        };
      } catch (error) {
        // An unknown IANA name makes Intl throw a RangeError. Turn it into a
        // recoverable tool error so the model can retry with a valid zone.
        if (error instanceof RangeError) {
          return {
            content: [
              {
                type: "text",
                text: `Unknown time zone "${requestedTimeZone}". Use an IANA time zone such as "Asia/Karachi", "America/New_York", or "UTC".`,
              },
            ],
            isError: true,
          };
        }

        throw error;
      }
    },
  );

  return server;
}
