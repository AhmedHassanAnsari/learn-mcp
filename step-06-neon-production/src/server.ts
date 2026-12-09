import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { forTenant } from "./database";
import type { TenantDatabase } from "./database";

type Tenant = { userId: string; orgId: string; role: "admin" | "member" };

import {
  customerExistsSql,
  flatQuestionSql,
  insertOrderItemSql,
  insertOrderSql,
  listOrdersSql,
  nextOrderIdSql,
  normalizedQuestionSql,
  productsForOrderSql,
  questions,
} from "./business-queries";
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

const cursorSchema = z.object({ orderDate: z.iso.date(), orderId: z.number().int().positive() });
const orderValidationError = "The order could not be created. Check that the customer and products belong to this company and try again.";

class RecoverableOrderError extends Error {}

function encodeCursor(cursor: z.infer<typeof cursorSchema>): string {
  return btoa(JSON.stringify(cursor)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeCursor(value: string): z.infer<typeof cursorSchema> | null {
  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const parsed: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    const result = cursorSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function moneyCents(value: string): number {
  const [whole = "0", fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
}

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
  const server = new McpServer({ name: "learn-mcp-step-06", version: "0.1.0" });

  server.registerTool("describe_schema", {
    title: "Describe the Stockroom sales schema",
    description: "Show the sales tables, columns, types, nullability, and key constraints. Use when the user asks how the data is organized or how tables relate. This returns global schema metadata only, not business rows; business query results are scoped to the signed-in company.",
    inputSchema: z.object({}),
    outputSchema: z.object({ columns: z.array(schemaColumnSchema) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    try {
      const columns = await forTenant(tenant.orgId, async (client) => (await client.query<{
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
        ORDER BY c.table_schema, c.table_name, c.ordinal_position`)).rows);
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
      const rows = await forTenant(tenant.orgId, async (client) => (await client.query<BusinessRow>(
        flatQuestionSql[question], [tenant.orgId, fromDate, toDate, limit],
      )).rows);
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
      const { flatRows, normalizedAvailable, normalizedRows } = await forTenant(tenant.orgId, async (client) => {
        const flatRows = (await client.query<BusinessRow>(flatQuestionSql[question], [
          tenant.orgId, fromDate, toDate, limit,
        ])).rows;
        const presence = await client.query<{ normalized_available: boolean }>(
          "SELECT to_regclass('public.orders') IS NOT NULL AND to_regclass('public.order_items') IS NOT NULL AS normalized_available",
        );
        const normalizedAvailable = presence.rows[0]?.normalized_available ?? false;
        const normalizedRows = normalizedAvailable
          ? (await client.query<BusinessRow>(normalizedQuestionSql[question], [
            tenant.orgId, fromDate, toDate, limit,
          ])).rows
          : null;
        return { flatRows, normalizedAvailable, normalizedRows };
      });
      const flat = toRowsTable(flatRows);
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

  server.registerTool("list_orders", {
    title: "List Stockroom orders",
    description: "List this company's orders, newest first. Filter by an optional inclusive fromDate, exclusive toDate, customerId, or productId. Use the returned cursor to fetch the next page; the company is always taken from the signed-in connection.",
    inputSchema: z.object({
      fromDate: z.iso.date().optional().describe("Inclusive first order date."),
      toDate: z.iso.date().optional().describe("Exclusive last order date."),
      customerId: z.string().trim().min(1).max(128).optional(),
      productId: z.string().trim().min(1).max(128).optional(),
      pageSize: z.number().int().min(1).max(25).default(10),
      cursor: z.string().min(1).max(128).optional().describe("Cursor returned by the previous page."),
    }),
    outputSchema: z.object({
      orders: z.array(z.object({
        orderId: z.number().int().positive(),
        orderDate: z.iso.date(),
        customerId: z.string(),
        customerName: z.string(),
        lineCount: z.number().int().nonnegative(),
        total: z.string(),
      })),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ fromDate, toDate, customerId, productId, pageSize, cursor: cursorValue }) => {
    if (fromDate && toDate && fromDate >= toDate) {
      return { isError: true, content: [{ type: "text", text: "fromDate must be earlier than toDate." }] };
    }
    const cursor = cursorValue ? decodeCursor(cursorValue) : null;
    if (cursorValue && !cursor) {
      return { isError: true, content: [{ type: "text", text: "The page cursor is invalid. Start again without a cursor." }] };
    }
    try {
      const rows = await forTenant(tenant.orgId, async (client) => (await client.query<{
        order_id: number;
        order_date: string;
        customer_id: string;
        customer_name: string;
        line_count: number;
        total: string;
      }>(listOrdersSql, [
        tenant.orgId,
        fromDate ?? null,
        toDate ?? null,
        customerId ?? null,
        productId ?? null,
        cursor?.orderDate ?? null,
        cursor?.orderId ?? null,
        pageSize + 1,
      ])).rows);
      const hasMore = rows.length > pageSize;
      const page = rows.slice(0, pageSize);
      const last = page.at(-1);
      const nextCursor = hasMore && last
        ? encodeCursor({ orderDate: last.order_date, orderId: last.order_id })
        : null;
      const orders = page.map((row) => ({
        orderId: row.order_id,
        orderDate: row.order_date,
        customerId: row.customer_id,
        customerName: row.customer_name,
        lineCount: row.line_count,
        total: row.total,
      }));
      return {
        content: [{
          type: "text",
          text: orders.length
            ? `${orders.length} order(s)${hasMore ? " (more available)" : ""}:\n${orders.map((order) => `${order.orderDate} · #${order.orderId} · ${order.customerName} · ${order.lineCount} line(s) · $${order.total}`).join("\n")}`
            : "No orders matched those filters.",
        }],
        structuredContent: { orders, hasMore, nextCursor },
      };
    } catch (error) {
      return queryError(error);
    }
  });

  server.registerTool("get_sales_summary", {
    title: "Summarize Stockroom sales",
    description: "Summarize this company's sales by month, product, or customer for a date range. Results are ranked or ordered and capped to keep the response compact.",
    inputSchema: z.object({
      breakdown: z.enum(["month", "product", "customer"]),
      fromDate: z.iso.date(),
      toDate: z.iso.date(),
      limit: z.number().int().min(1).max(20).default(10),
    }),
    outputSchema: z.object({
      breakdown: z.enum(["month", "product", "customer"]),
      result: rowsSchema,
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ breakdown, fromDate, toDate, limit }) => {
    if (fromDate >= toDate) {
      return { isError: true, content: [{ type: "text", text: "fromDate must be earlier than toDate." }] };
    }
    const question: Question = breakdown === "month"
      ? "revenue_by_month"
      : breakdown === "product" ? "top_products" : "best_customers";
    try {
      const rows = await forTenant(tenant.orgId, async (client) => (await client.query<BusinessRow>(
        normalizedQuestionSql[question], [tenant.orgId, fromDate, toDate, limit],
      )).rows);
      const result = toRowsTable(rows);
      return {
        content: [{
          type: "text",
          text: `${breakdown} sales (${fromDate} to ${toDate}, end date exclusive):\n${renderRowsTable(result)}`,
        }],
        structuredContent: { breakdown, result },
      };
    } catch (error) {
      return queryError(error);
    }
  });

  server.registerTool("create_order", {
    title: "Create a Stockroom order",
    description: "Create an order for a customer in the signed-in company. Provide product IDs and quantities; current catalog prices are copied into the order lines automatically. The company cannot be selected in the input.",
    inputSchema: z.object({
      customerId: z.string().trim().min(1).max(128),
      orderDate: z.iso.date(),
      items: z.array(z.object({
        productId: z.string().trim().min(1).max(128),
        quantity: z.number().int().min(1).max(10_000),
      }).strict()).min(1).max(30),
    }).strict(),
    outputSchema: z.object({
      orderId: z.number().int().positive(),
      orderDate: z.iso.date(),
      itemCount: z.number().int().positive(),
      total: z.string(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ customerId, orderDate, items }) => {
    const productIds = items.map((item) => item.productId);
    if (new Set(productIds).size !== productIds.length) {
      return { isError: true, content: [{ type: "text", text: "Add each product once and set its quantity on that line." }] };
    }
    try {
      const created = await forTenant(tenant.orgId, async (client: TenantDatabase) => {
        // Serialize order ID allocation for this company inside the same transaction.
        await client.query("SELECT pg_advisory_xact_lock(27106, hashtext($1))", [tenant.orgId]);
        const customer = await client.query(customerExistsSql, [tenant.orgId, customerId]);
        if (!customer.rowCount) throw new RecoverableOrderError(orderValidationError);
        const products = await client.query<{ product_id: string; list_price: string }>(productsForOrderSql, [
          tenant.orgId, productIds,
        ]);
        if (products.rowCount !== items.length) throw new RecoverableOrderError(orderValidationError);

        const allocated = await client.query<{ order_id: number }>(nextOrderIdSql, [tenant.orgId]);
        const orderId = allocated.rows[0]?.order_id;
        if (!orderId) throw new Error("Could not allocate an order ID.");
        await client.query(insertOrderSql, [tenant.orgId, orderId, orderDate, customerId]);

        const prices = new Map(products.rows.map((product) => [product.product_id, product.list_price]));
        let totalCents = 0;
        for (const item of items) {
          const price = prices.get(item.productId);
          if (price === undefined) throw new RecoverableOrderError(orderValidationError);
          await client.query(insertOrderItemSql, [tenant.orgId, orderId, item.productId, price, item.quantity]);
          totalCents += moneyCents(price) * item.quantity;
        }
        return { orderId, orderDate, itemCount: items.length, totalCents };
      });
      const total = `${Math.floor(created.totalCents / 100)}.${String(created.totalCents % 100).padStart(2, "0")}`;
      return {
        content: [{ type: "text", text: `Created order #${created.orderId} for $${total} using current catalog prices.` }],
        structuredContent: { orderId: created.orderId, orderDate: created.orderDate, itemCount: created.itemCount, total },
      };
    } catch (error) {
      if (error instanceof RecoverableOrderError) {
        return { isError: true, content: [{ type: "text", text: error.message }] };
      }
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

