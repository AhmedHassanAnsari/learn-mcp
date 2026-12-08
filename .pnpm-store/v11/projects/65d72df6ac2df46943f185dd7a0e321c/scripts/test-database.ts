import assert from "node:assert/strict";

import { Client } from "pg";

import { createPgClient } from "../src/pg-client.ts";
import { flatQuestionSql, normalizedQuestionSql, questions } from "../src/business-queries.ts";

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error("TEST_DATABASE_URL must point to the disposable local test database.");

const databaseUrl = new URL(connectionString);
if (!["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname)) {
  throw new Error("Database integration tests only run against the local disposable PostgreSQL container.");
}

const client: Client = createPgClient(connectionString);
let checks = 0;

try {
  await client.connect();

  const applied = await client.query<{ filename: string }>(
    "SELECT filename FROM public.schema_migrations ORDER BY filename",
  );
  assert.deepEqual(applied.rows.map((row) => row.filename), [
    "001_flat_sales.sql",
    "002_first_normal_form.sql",
    "003_second_normal_form.sql",
    "004_third_normal_form.sql",
  ]);
  checks += 1;

  const counts = await client.query<{ table_name: string; count: string }>(`
    SELECT 'flat_sales' AS table_name, count(*)::text AS count
    FROM staging.flat_sales WHERE org_id = 'demo-org'
    UNION ALL SELECT 'customers', count(*)::text FROM public.customers WHERE org_id = 'demo-org'
    UNION ALL SELECT 'categories', count(*)::text FROM public.categories WHERE org_id = 'demo-org'
    UNION ALL SELECT 'products', count(*)::text FROM public.products WHERE org_id = 'demo-org'
    UNION ALL SELECT 'orders', count(*)::text FROM public.orders WHERE org_id = 'demo-org'
    UNION ALL SELECT 'order_items', count(*)::text FROM public.order_items WHERE org_id = 'demo-org'
    ORDER BY table_name
  `);
  assert.deepEqual(Object.fromEntries(counts.rows.map((row) => [row.table_name, Number(row.count)])), {
    categories: 7,
    customers: 10,
    flat_sales: 39,
    order_items: 43,
    orders: 37,
    products: 19,
  });
  checks += 1;

  const parameters = ["demo-org", "2025-01-01", "2026-01-01", 50] as const;
  for (const question of questions) {
    const [flat, normalized] = await Promise.all([
      client.query(flatQuestionSql[question], [...parameters]),
      client.query(normalizedQuestionSql[question], [...parameters]),
    ]);
    assert.deepEqual(
      normalized.rows,
      flat.rows,
      `${question} should return the same data from flat and normalized designs`,
    );
    checks += 1;
  }

  await client.query("BEGIN");
  try {
    await client.query(`
      INSERT INTO staging.flat_sales (
        org_id, order_id, order_date, customer_name, customer_email, customer_city,
        product_name, category_name, unit_price, quantity
      ) VALUES ('other-org', 9001, '2025-04-01', 'Other Tenant', 'other@example.test',
        'Dover', 'Private Test Widget', 'Private Test Category', 5.00, 1)
    `);
    await client.query(
      "INSERT INTO public.categories (org_id, category_id, name) VALUES ('other-org', 'other-category', 'Private Test Category')",
    );
    await client.query(
      "INSERT INTO public.customers (org_id, customer_id, name, email, city) VALUES ('other-org', 'other-customer', 'Other Tenant', 'other@example.test', 'Dover')",
    );
    await client.query(
      "INSERT INTO public.products (org_id, product_id, name, category_id, list_price) VALUES ('other-org', 'other-product', 'Private Test Widget', 'other-category', 5.00)",
    );
    await client.query(
      "INSERT INTO public.orders (org_id, order_id, order_date, customer_id) VALUES ('other-org', 9001, '2025-04-01', 'other-customer')",
    );
    await client.query(
      "INSERT INTO public.order_items (org_id, order_id, product_id, unit_price, quantity) VALUES ('other-org', 9001, 'other-product', 5.00, 1)",
    );

    const demoResults = await client.query(flatQuestionSql.top_products, [...parameters]);
    const otherResults = await client.query(flatQuestionSql.top_products, ["other-org", ...parameters.slice(1)]);
    assert.equal(demoResults.rows.some((row) => row.product_name === "Private Test Widget"), false);
    assert.deepEqual(otherResults.rows.map((row) => row.product_name), ["Private Test Widget"]);
    checks += 1;

    await client.query("SAVEPOINT cross_org_reference");
    await assert.rejects(
      client.query(
        "INSERT INTO public.orders (org_id, order_id, order_date, customer_id) VALUES ('demo-org', 9999, '2025-04-01', 'other-customer')",
      ),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "23503"),
    );
    await client.query("ROLLBACK TO SAVEPOINT cross_org_reference");
    checks += 1;
  } finally {
    await client.query("ROLLBACK");
  }

  console.log(`PostgreSQL integration checks passed: ${checks}`);
} finally {
  await client.end().catch(() => {});
}
