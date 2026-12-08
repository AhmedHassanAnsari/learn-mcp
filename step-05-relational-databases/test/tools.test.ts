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

describe("step 05 read-only sales tools", () => {
  it("publishes the three fixed-query tools with clear descriptions and read-only annotations", async () => {
    const tools = await listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect([...byName.keys()]).toEqual([
      "describe_schema",
      "answer_business_question",
      "compare_designs",
      "list_company_members",
    ]);

    for (const name of ["describe_schema", "answer_business_question", "compare_designs"]) {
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
});
