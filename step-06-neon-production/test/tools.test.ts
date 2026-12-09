import { describe, expect, it } from "vitest";

import { callTool, listTools } from "./mcp-test-client";

const questionNames = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_month",
  "orders_by_city",
  "average_order_value",
  "sales_by_category",
  "repeat_customers",
  "daily_revenue",
  "order_count",
];

describe("Step 06 sales tools", () => {
  it("publishes the fixed-query tools with clear descriptions and read-only annotations", async () => {
    const tools = await listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect([...byName.keys()]).toEqual([
      "describe_schema",
      "answer_business_question",
      "compare_designs",
      "list_orders",
      "get_sales_summary",
      "create_order",
      "list_company_members",
    ]);

    for (const name of ["describe_schema", "answer_business_question", "compare_designs", "list_orders", "get_sales_summary"]) {
      const tool = byName.get(name);
      expect(tool?.description?.length ?? 0, `${name} should explain when the model should use it`).toBeGreaterThan(50);
      expect(tool?.annotations?.readOnlyHint).toBe(true);
      expect(tool?.outputSchema?.type).toBe("object");
    }

    const schema = byName.get("describe_schema");
    expect(schema?.inputSchema.properties ?? {}).toEqual({});

    for (const name of ["answer_business_question", "compare_designs"]) {
      const tool = byName.get(name);
      expect(tool?.inputSchema.properties?.question).toMatchObject({ enum: questionNames });
      expect(tool?.inputSchema.properties).not.toHaveProperty("sql");
      expect(tool?.inputSchema.properties).not.toHaveProperty("orgId");
      expect(tool?.inputSchema.properties?.fromDate).toMatchObject({ type: "string", format: "date" });
      expect(tool?.inputSchema.properties?.toDate).toMatchObject({ type: "string", format: "date" });
    }

    const listOrders = byName.get("list_orders");
    expect(listOrders?.inputSchema.properties?.pageSize).toMatchObject({ type: "integer", minimum: 1, maximum: 25 });
    expect(listOrders?.inputSchema.properties).not.toHaveProperty("orgId");
    expect(listOrders?.inputSchema.properties).not.toHaveProperty("userId");

    const summary = byName.get("get_sales_summary");
    expect(summary?.inputSchema.properties?.breakdown).toMatchObject({ enum: ["month", "product", "customer"] });

    const createOrder = byName.get("create_order");
    expect(createOrder?.annotations?.readOnlyHint).toBe(false);
    expect(createOrder?.annotations?.idempotentHint).toBe(false);
    expect(createOrder?.inputSchema.required).toEqual(expect.arrayContaining(["customerId", "orderDate", "items"]));
    expect(createOrder?.inputSchema.properties).not.toHaveProperty("orgId");
    expect(createOrder?.inputSchema.properties).not.toHaveProperty("unitPrice");
  });

  it("keeps the existing auth-only company-members tool admin restricted", async () => {
    const result = await callTool("list_company_members", {}, {
      userId: "regular-member",
      role: "member",
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("403 Forbidden");
    expect(result.content[0]?.text).toContain("only a company admin");
  });

  it("rejects a reversed date range before querying the database", async () => {
    const result = await callTool("answer_business_question", {
      question: "monthly_revenue",
      fromDate: "2025-04-01",
      toDate: "2025-03-01",
      limit: 10,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("fromDate must be earlier than toDate");
  });

  it("returns a recoverable validation result when create_order repeats a product", async () => {
    const result = await callTool("create_order", {
      customerId: "customer-1",
      orderDate: "2025-05-01",
      items: [
        { productId: "product-1", quantity: 1 },
        { productId: "product-1", quantity: 2 },
      ],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Add each product once");
  });

  it("rejects an invalid cursor without querying the database", async () => {
    const result = await callTool("list_orders", { cursor: "not-a-cursor" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Start again without a cursor");
  });
});
