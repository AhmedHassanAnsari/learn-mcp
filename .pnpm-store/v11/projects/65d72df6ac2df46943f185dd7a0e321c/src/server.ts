import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { queryDatabase } from "./database";

type Tenant = { userId: string; orgId: string; role: "admin" | "member" };

import { flatQuestionSql, normalizedQuestionSql, questions } from "./business-queries";
import type { BusinessRow, Question } from "./business-queries";

const tenantSchema = z.object({
  userId: z.string(),
  orgId: z.string(),
  role: z.enum(["admin", "member"]),
});

const rowsSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string().nullable())),
});

const schemaColumnSchema = z.object({
  schema: z.string(),
  table: z.string(),
  column: z.string(),
  type: z.string(),
  nullable: z.boolean(),
  keys: z.string(),
});

const comparisonSchema = z.object({
  question: z.enum(questions),
  normalizedAvailable: z.boolean(),
  flat: rowsSchema,
  normalized: rowsSchema.nullable(),
  difference: z.object({
    identicalRows: z.boolean(),
    flatOnlyCount: z.number().int().nonnegative(),
    normalizedOnlyCount: z.number().int().nonnegative(),
    examples: z.array(z.object({
      design: z.enum(["flat", "normalized"]),
      values: z.array(z.string().nullable()),
    })),
  }),
  anomalies: z.array(z.string()),
});

type RowsTable = z.infer<typeof rowsSchema>;
function toRowsTable(rows: BusinessRow[]): RowsTable {
  const columns = rows.length ? Object.keys(rows[0]) : [];
  return {
    columns,
    rows: rows.map((row) => columns.map((column) =>
      row[column] === null || row[column] === undefined ? null : String(row[column])),
    ),
  };
}

function renderRowsTable(result: RowsTable): string {
  if (result.rows.length === 0) return "No rows matched this question.";
  const header = result.columns.join(" | ");
  const body = result.rows.map((row) => row.map((value) => value ?? "—").join(" | "));
  return [header, ...body].join("\n");
}

function rowKey(columns: string[], values: (string | null)[]): string {
  return JSON.stringify(columns.map((column, index) => [column, values[index]]));
}

function compareRows(flat: RowsTable, normalized: RowsTable): z.infer<typeof comparisonSchema>["difference"] {
  const normalizedCounts = new Map<string, number>();
  for (const row of normalized.rows) {
    const key = rowKey(normalized.columns, row);
    normalizedCounts.set(key, (normalizedCounts.get(key) ?? 0) + 1);
  }

  const flatOnlyRows: (string | null)[][] = [];
  let matches = 0;
  for (const row of flat.rows) {
    const key = rowKey(flat.columns, row);
    const count = normalizedCounts.get(key) ?? 0;
    if (count > 0) {
      normalizedCounts.set(key, count - 1);
      matches += 1;
    } else if (flatOnlyRows.length < 3) {
      flatOnlyRows.push(row);
    }
  }

  const normalizedOnlyRows: (string | null)[][] = [];
  for (const [key, count] of normalizedCounts) {
    if (count <= 0) continue;
    const row = normalized.rows.find((candidate) => rowKey(normalized.columns, candidate) === key);
    if (row) {
      for (let index = 0; index < Math.min(count, 3 - normalizedOnlyRows.length); index += 1) {
        normalizedOnlyRows.push(row);
      }
    }
    if (normalizedOnlyRows.length >= 3) break;
  }

  const examples = [
    ...flatOnlyRows.map((values) => ({ design: "flat" as const, values })),
    ...normalizedOnlyRows.map((values) => ({ design: "normalized" as const, values })),
  ];
  const flatOnlyCount = flat.rows.length - matches;
  const normalizedOnlyCount = normalized.rows.length - matches;
  return {
    identicalRows: flatOnlyCount === 0 && normalizedOnlyCount === 0,
    flatOnlyCount,
    normalizedOnlyCount,
    examples,
  };
}

function queryError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown";
  console.error("Stockroom business database query failed.", code);
  return {
    isError: true as const,
    content: [{
      type: "text" as const,
      text: "The sales database could not answer this request. Check that its migrations have been applied and try again.",
    }],
  };
}

const knownFlatDesignAnomalies = [
  "Update anomaly: customer name, email, and city repeat on order lines, so a partial city change can leave conflicting customer records.",
  "Insert anomaly: a customer or product cannot be recorded independently because the flat table requires a complete order line.",
  "Delete anomaly: deleting a product's last order line also removes the only copy of its name, category, and price.",
];

export function createServer(owner: Tenant): McpServer {
  const tenant = tenantSchema.parse(owner);
  const server = new McpServer({ name: "learn-mcp-step-05", version: "0.1.0" });

  server.registerTool("describe_schema", {
    title: "Describe the Stockroom sales schema",
    description: "Show the sales tables, columns, types, nullability, and key constraints. Use when the user asks how the data is organized or how tables relate. This returns global schema metadata only, not business rows; business query results are scoped to the signed-in company.",
    inputSchema: z.object({}),
    outputSchema: z.object({ columns: z.array(schemaColumnSchema) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    try {
      const columns = await queryDatabase<{
        schema_name: string;
        table_name: string;
        column_name: string;
        data_type: string;
        is_nullable: boolean;
        keys: string;
      }>(`WITH foreign_targets AS (
          SELECT constraint_catalog, constraint_schema, constraint_name,
            table_schema AS referenced_schema, table_name AS referenced_table
          FROM information_schema.constraint_column_usage
          GROUP BY constraint_catalog, constraint_schema, constraint_name,
            table_schema, table_name
        )
        SELECT c.table_schema AS schema_name, c.table_name, c.column_name,
          c.data_type, (c.is_nullable = 'YES') AS is_nullable,
          coalesce(string_agg(DISTINCT
            CASE
              WHEN tc.constraint_type = 'FOREIGN KEY' AND ft.referenced_table IS NOT NULL
                THEN tc.constraint_type || ' (' || tc.constraint_name || ') REFERENCES '
                  || ft.referenced_schema || '.' || ft.referenced_table
              WHEN tc.constraint_type IS NOT NULL
                THEN tc.constraint_type || ' (' || tc.constraint_name || ')'
              ELSE NULL
            END, '; '), '') AS keys
        FROM information_schema.columns c
        LEFT JOIN information_schema.key_column_usage k
          ON k.table_schema = c.table_schema
          AND k.table_name = c.table_name
          AND k.column_name = c.column_name
        LEFT JOIN information_schema.table_constraints tc
          ON tc.constraint_schema = k.constraint_schema
          AND tc.table_schema = k.table_schema
          AND tc.table_name = k.table_name
          AND tc.constraint_name = k.constraint_name
        LEFT JOIN foreign_targets ft
          ON ft.constraint_catalog = tc.constraint_catalog
          AND ft.constraint_schema = tc.constraint_schema
          AND ft.constraint_name = tc.constraint_name
          AND tc.constraint_type = 'FOREIGN KEY'
        WHERE c.table_schema IN ('staging', 'public')
          AND c.table_name IN (
            'flat_sales', 'sales_1nf', 'orders_2nf', 'products_2nf',
            'order_items_2nf', 'customers', 'categories', 'products',
            'orders', 'order_items'
          )
        GROUP BY c.table_schema, c.table_name, c.ordinal_position,
          c.column_name, c.data_type, c.is_nullable
        ORDER BY c.table_schema, c.table_name, c.ordinal_position`);
      const structuredColumns = columns.map((column) => schemaColumnSchema.parse({
        schema: column.schema_name,
        table: column.table_name,
        column: column.column_name,
        type: column.data_type,
        nullable: column.is_nullable,
        keys: column.keys,
      }));
      const byTable = new Map<string, typeof structuredColumns>();
      for (const column of structuredColumns) {
        const key = `${column.schema}.${column.table}`;
        byTable.set(key, [...(byTable.get(key) ?? []), column]);
      }
      const readableSchema = [...byTable.entries()].map(([table, tableColumns]) =>
        `${table}\n${tableColumns.map((column) =>
          `  ${column.column} ${column.type}${column.nullable ? " NULL" : " NOT NULL"}${column.keys ? ` — ${column.keys}` : ""}`,
        ).join("\n")}`,
      ).join("\n\n");
      return {
        content: [{
          type: "text",
          text: structuredColumns.length
            ? `Stockroom sales schema (metadata only; business rows are tenant-scoped):\n\n${readableSchema}`
            : "No sales tables have been migrated yet.",
        }],
        structuredContent: { columns: structuredColumns },
      };
    } catch (error) {
      return queryError(error);
    }
  });

  server.registerTool("answer_business_question", {
    title: "Answer a Stockroom sales question",
    description: "Answer one of the named Stockroom sales questions with a reviewed, fixed SQL query. Use when the user asks for a total, trend, ranking, customer, city, or order statistic. Select the question and date range; results are always scoped to the signed-in company. This tool never accepts or runs SQL supplied by the model.",
    inputSchema: z.object({
      question: z.enum(questions).describe("Named business question to answer."),
      fromDate: z.iso.date().describe("Inclusive start date in YYYY-MM-DD format."),
      toDate: z.iso.date().describe("Exclusive end date in YYYY-MM-DD format."),
      limit: z.number().int().min(1).max(50).default(10).describe("Maximum result rows (1–50)."),
    }),
    outputSchema: z.object({ question: z.enum(questions), result: rowsSchema }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ question, fromDate, toDate, limit }) => {
    try {
      if (fromDate >= toDate) {
        return { isError: true, content: [{ type: "text", text: "fromDate must be earlier than toDate." }] };
      }
      const rows = await queryDatabase<BusinessRow>(flatQuestionSql[question], [
        tenant.orgId, fromDate, toDate, limit,
      ]);
      const result = toRowsTable(rows);
      return {
        content: [{
          type: "text",
          text: `${question} for the signed-in company (${fromDate} to ${toDate}, end date exclusive):\n${renderRowsTable(result)}`,
        }],
        structuredContent: { question, result },
      };
    } catch (error) {
      return queryError(error);
    }
  });

  server.registerTool("compare_designs", {
    title: "Compare flat and normalized sales designs",
    description: "Run one named business question against both staging.flat_sales and the normalized 3NF tables, then report row differences and the update, insert, and delete anomalies caused by storing everything in one flat table. Use during the normalization walkthrough. It is limited to supported named questions, uses fixed parameterized SQL, and scopes both designs to the signed-in company.",
    inputSchema: z.object({
      question: z.enum(questions).describe("Named question to compare across the flat and normalized designs."),
      fromDate: z.iso.date().describe("Inclusive start date in YYYY-MM-DD format."),
      toDate: z.iso.date().describe("Exclusive end date in YYYY-MM-DD format."),
      limit: z.number().int().min(1).max(50).default(10),
    }),
    outputSchema: comparisonSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ question, fromDate, toDate, limit }) => {
    try {
      if (fromDate >= toDate) {
        return { isError: true, content: [{ type: "text", text: "fromDate must be earlier than toDate." }] };
      }
      const flatRows = await queryDatabase<BusinessRow>(flatQuestionSql[question], [
        tenant.orgId, fromDate, toDate, limit,
      ]);
      const presence = await queryDatabase<{ normalized_available: boolean }>(
        "SELECT to_regclass('public.orders') IS NOT NULL AND to_regclass('public.order_items') IS NOT NULL AS normalized_available",
      );
      const normalizedAvailable = presence[0]?.normalized_available ?? false;
      const flat = toRowsTable(flatRows);
      const normalizedRows = normalizedAvailable
        ? await queryDatabase<BusinessRow>(normalizedQuestionSql[question], [
          tenant.orgId, fromDate, toDate, limit,
        ])
        : null;
      const normalized = normalizedRows ? toRowsTable(normalizedRows) : null;
      const difference = normalized
        ? compareRows(flat, normalized)
        : { identicalRows: false, flatOnlyCount: flat.rows.length, normalizedOnlyCount: 0, examples: [] };
      const summary = normalizedAvailable
        ? difference.identicalRows
          ? "The selected question returned identical rows in both designs."
          : `The designs differ: ${difference.flatOnlyCount} flat-only and ${difference.normalizedOnlyCount} normalized-only row(s).`
        : "The flat result is ready; apply the normalized-table migration to enable the comparison.";
      const renderedComparison = normalized
        ? `\n\nFlat result:\n${renderRowsTable(flat)}\n\nNormalized result:\n${renderRowsTable(normalized)}`
        : `\n\nFlat result:\n${renderRowsTable(flat)}`;
      const renderedAnomalies = knownFlatDesignAnomalies.map((anomaly) => `- ${anomaly}`).join("\n");
      return {
        content: [{
          type: "text",
          text: `${summary}${renderedComparison}\n\nFlat-table anomalies:\n${renderedAnomalies}`,
        }],
        structuredContent: {
          question,
          normalizedAvailable,
          flat,
          normalized,
          difference,
          anomalies: knownFlatDesignAnomalies,
        },
      };
    } catch (error) {
      return queryError(error);
    }
  });

  server.registerTool("list_company_members", {
    title: "List company members",
    description: "List users and current roles in the company selected for this connection. Use only when an admin asks who belongs to this company. This reads auth data from D1 and never accepts a company ID.",
    inputSchema: z.object({}),
    outputSchema: z.object({
      members: z.array(z.object({
        userId: z.string(),
        name: z.string(),
        email: z.string(),
        role: z.enum(["admin", "member"]),
      })),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    if (tenant.role !== "admin") {
      return { isError: true, content: [{ type: "text", text: "403 Forbidden: only a company admin can list company members." }] };
    }
    const rows = await env.AUTH_DB.prepare(
      "SELECT user.id AS userId, user.name AS name, user.email AS email, member.role AS role FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ? ORDER BY user.name",
    ).bind(tenant.orgId).all<{ userId: string; name: string; email: string; role: "admin" | "member" }>();
    const members = rows.results ?? [];
    return {
      content: [{
        type: "text",
        text: members.length
          ? members.map((member) => `${member.name} <${member.email}> — ${member.role}`).join("\n")
          : "No company members found.",
      }],
      structuredContent: { members },
    };
  });

  return server;
}

