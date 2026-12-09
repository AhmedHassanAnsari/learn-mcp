import { describe, expect, it } from "vitest";

import { listTools } from "./mcp-test-client";

describe("stateless MCP handler", () => {
  it("returns the same step 06 tool catalog across concurrent requests", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => listTools()));
    const first = results[0]?.map((tool) => tool.name);
    expect(first).toEqual([
      "describe_schema",
      "answer_business_question",
      "compare_designs",
      "list_orders",
      "get_sales_summary",
      "create_order",
      "list_company_members",
    ]);
    for (const tools of results.slice(1)) {
      expect(tools.map((tool) => tool.name)).toEqual(first);
    }
  }, 15_000);
});
