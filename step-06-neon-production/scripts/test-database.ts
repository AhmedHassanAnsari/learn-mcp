import assert from "node:assert/strict";

import { Client } from "pg";

import { createPgClient } from "../src/pg-client.ts";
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
} from "../src/business-queries.ts";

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
    "005_production_data_security.sql",
  ]);
  checks += 1;

  const role = await client.query<{ rolbypassrls: boolean; rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean }>(
    "SELECT rolbypassrls, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'stockroom_connector'",
  );
  assert.deepEqual(role.rows[0], {
    rolbypassrls: false,
    rolsuper: false,
    rolcreatedb: false,
    rolcreaterole: false,
  });
  checks += 1;

  const protectedTables = await client.query<{ table_name: string; rowsecurity: boolean; force_row_security: boolean }>(`
    SELECT n.nspname || '.' || c.relname AS table_name,
      c.relrowsecurity AS rowsecurity, c.relforcerowsecurity AS force_row_security
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE (n.nspname, c.relname) IN (
      ('staging', 'flat_sales'), ('staging', 'sales_1nf'), ('staging', 'orders_2nf'),
      ('staging', 'products_2nf'), ('staging', 'order_items_2nf'),
      ('public', 'customers'), ('public', 'categories'), ('public', 'products'),
      ('public', 'orders'), ('public', 'order_items')
    )
    ORDER BY table_name
  `);
  assert.equal(protectedTables.rows.length, 10);
  assert.ok(protectedTables.rows.every((row) => row.rowsecurity && row.force_row_security));
  checks += 1;

  const policies = await client.query<{ count: string }>(`
    SELECT count(*)::text AS count
    FROM pg_policies
    WHERE policyname = 'tenant_isolation'
      AND roles = ARRAY['public']::name[]
      AND qual ILIKE '%org_id%current_setting%app.tenant_id%'
      AND with_check = qual
  `);
  assert.equal(policies.rows[0]?.count, "10", "every business table needs matching tenant USING and WITH CHECK policies for all roles");
  checks += 1;

  const grants = await client.query<{ can_read: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean; can_truncate: boolean; can_create_schema: boolean }>(`
    SELECT
      has_table_privilege('stockroom_connector', 'public.orders', 'SELECT') AS can_read,
      has_table_privilege('stockroom_connector', 'public.orders', 'INSERT') AS can_insert,
      has_table_privilege('stockroom_connector', 'public.orders', 'UPDATE') AS can_update,
      has_table_privilege('stockroom_connector', 'public.orders', 'DELETE') AS can_delete,
      has_table_privilege('stockroom_connector', 'public.orders', 'TRUNCATE') AS can_truncate,
      has_schema_privilege('stockroom_connector', 'public', 'CREATE') AS can_create_schema
  `);
  assert.deepEqual(grants.rows[0], {
    can_read: true,
    can_insert: true,
    can_update: true,
    can_delete: true,
    can_truncate: false,
    can_create_schema: false,
  });
  checks += 1;

  const unsafeObjects = await client.query<{ count: string }>(`
    SELECT count(*)::text AS count
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'staging') AND p.prosecdef
  `);
  assert.equal(unsafeObjects.rows[0]?.count, "0", "the connector must not be exposed to SECURITY DEFINER functions");
  const unsafeViews = await client.query<{ count: string }>(`
    SELECT count(*)::text AS count FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm')
  `);
  assert.equal(unsafeViews.rows[0]?.count, "0", "the connector has no view or materialized view surface");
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

  const firstPage = await client.query<{
    order_id: number;
    order_date: string;
    customer_id: string;
    customer_name: string;
    line_count: number;
    total: string;
  }>(listOrdersSql, ["demo-org", null, null, null, null, null, null, 6]);
  assert.equal(firstPage.rows.length, 6, "list_orders should fetch one row beyond a five-row page");
  const visiblePage = firstPage.rows.slice(0, 5);
  assert.ok(visiblePage.every((row, index) => index === 0 ||
    visiblePage[index - 1]!.order_date > row.order_date ||
    (visiblePage[index - 1]!.order_date === row.order_date && visiblePage[index - 1]!.order_id > row.order_id)));
  const cursorRow = visiblePage.at(-1)!;
  const nextPage = await client.query(listOrdersSql, [
    "demo-org", null, null, null, null, cursorRow.order_date, cursorRow.order_id, 6,
  ]);
  assert.ok(nextPage.rows.slice(0, 5).every((row) =>
    row.order_date < cursorRow.order_date ||
    (row.order_date === cursorRow.order_date && row.order_id < cursorRow.order_id)));
  assert.equal(new Set([...visiblePage, ...nextPage.rows.slice(0, 5)].map((row) => row.order_id)).size, 10);
  checks += 1;

  const sampleFilter = await client.query<{ customer_id: string; product_id: string }>(`
    SELECT o.customer_id, i.product_id
    FROM public.orders o JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = 'demo-org'
    ORDER BY o.order_date, o.order_id
    LIMIT 1
  `);
  const filter = sampleFilter.rows[0];
  assert.ok(filter);
  const customerPage = await client.query(listOrdersSql, ["demo-org", null, null, filter.customer_id, null, null, null, 26]);
  assert.ok(customerPage.rows.length > 0 && customerPage.rows.every((row) => row.customer_id === filter.customer_id));
  const productPage = await client.query(listOrdersSql, ["demo-org", null, null, null, filter.product_id, null, null, 26]);
  assert.ok(productPage.rows.length > 0);
  checks += 1;

  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-org"]);
    await client.query("SELECT pg_advisory_xact_lock(27106, hashtext($1))", ["demo-org"]);
    const customer = await client.query(customerExistsSql, ["demo-org", filter.customer_id]);
    assert.ok(customer.rowCount);
    const products = await client.query<{ product_id: string; list_price: string }>(productsForOrderSql, [
      "demo-org", [filter.product_id],
    ]);
    assert.equal(products.rowCount, 1);
    const allocated = await client.query<{ order_id: number }>(nextOrderIdSql, ["demo-org"]);
    const orderId = allocated.rows[0]!.order_id;
    await client.query(insertOrderSql, ["demo-org", orderId, "2025-05-01", filter.customer_id]);
    await client.query(insertOrderItemSql, ["demo-org", orderId, filter.product_id, products.rows[0]!.list_price, 2]);
    const storedPrice = await client.query<{ unit_price: string; quantity: number }>(
      "SELECT unit_price::text AS unit_price, quantity FROM public.order_items WHERE org_id = $1 AND order_id = $2 AND product_id = $3",
      ["demo-org", orderId, filter.product_id],
    );
    assert.deepEqual(storedPrice.rows[0], { unit_price: products.rows[0]!.list_price, quantity: 2 });
    await assert.rejects(
      client.query(insertOrderItemSql, ["demo-org", orderId, "missing-product", "1.00", 1]),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "23503"),
    );
    await client.query("ROLLBACK");
    const rolledBack = await client.query(
      "SELECT 1 FROM public.orders WHERE org_id = $1 AND order_id = $2",
      ["demo-org", orderId],
    );
    assert.equal(rolledBack.rowCount, 0, "a failed item insert must roll back the parent order too");
    checks += 1;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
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

    await client.query("SAVEPOINT connector_matrix");
    await client.query("SET LOCAL ROLE stockroom_connector");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-org"]);
    const tenantTables = [
      "staging.flat_sales", "staging.sales_1nf", "staging.orders_2nf",
      "staging.products_2nf", "staging.order_items_2nf", "public.customers",
      "public.categories", "public.products", "public.orders", "public.order_items",
    ];
    for (const table of tenantTables) {
      const visible = await client.query<{ org_id: string }>(`SELECT DISTINCT org_id FROM ${table}`);
      assert.ok(visible.rows.every((row) => row.org_id === "demo-org"), `${table} must hide every other company`);
      assert.ok(visible.rows.length > 0, `${table} should contain the demo company's test rows`);
      checks += 1;
    }
    await assert.rejects(
      client.query(
        "INSERT INTO public.orders (org_id, order_id, order_date, customer_id) VALUES ('other-org', 9997, '2025-04-01', 'other-customer')",
      ),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "42501"),
    );
    await client.query("ROLLBACK TO SAVEPOINT connector_matrix");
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
