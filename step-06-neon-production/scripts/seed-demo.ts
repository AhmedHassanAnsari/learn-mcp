import { createPgClient } from "../src/pg-client.ts";
import { getConnectionString } from "./connection.ts";

const argIndex = process.argv.indexOf("--org-id");
const targetOrgId = argIndex >= 0 ? process.argv[argIndex + 1]?.trim() : undefined;

if (!targetOrgId) {
  throw new Error("Usage: npm run seed:demo -- --org-id <org-id-from-your-verified-session>");
}
if (targetOrgId === "demo-org") {
  throw new Error("The target company must be your own verified org_id, not demo-org.");
}
if (targetOrgId.length > 128) {
  throw new Error("The target org_id is too long.");
}

const client = createPgClient(await getConnectionString());

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [targetOrgId]);

  const targetHasRows = await client.query<{ has_rows: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM public.customers WHERE org_id = $1)
       OR EXISTS (SELECT 1 FROM public.categories WHERE org_id = $1)
       OR EXISTS (SELECT 1 FROM public.products WHERE org_id = $1)
       OR EXISTS (SELECT 1 FROM public.orders WHERE org_id = $1)
       OR EXISTS (SELECT 1 FROM public.order_items WHERE org_id = $1)
       AS has_rows`,
    [targetOrgId],
  );
  if (targetHasRows.rows[0]?.has_rows) {
    throw new Error("The target company already has business rows; this seed script only copies into an empty company.");
  }

  const categories = await client.query(
    `INSERT INTO public.categories (org_id, category_id, name)
     SELECT $1, category_id, name
     FROM public.categories
     WHERE org_id = 'demo-org'`,
    [targetOrgId],
  );
  const customers = await client.query(
    `INSERT INTO public.customers (org_id, customer_id, name, email, city)
     SELECT $1, customer_id, name, email, city
     FROM public.customers
     WHERE org_id = 'demo-org'`,
    [targetOrgId],
  );
  const products = await client.query(
    `INSERT INTO public.products (org_id, product_id, name, category_id, list_price)
     SELECT $1, product_id, name, category_id, list_price
     FROM public.products
     WHERE org_id = 'demo-org'`,
    [targetOrgId],
  );
  const orders = await client.query(
    `INSERT INTO public.orders (org_id, order_id, order_date, customer_id)
     SELECT $1, order_id, order_date, customer_id
     FROM public.orders
     WHERE org_id = 'demo-org'`,
    [targetOrgId],
  );
  const orderItems = await client.query(
    `INSERT INTO public.order_items (org_id, order_id, product_id, unit_price, quantity)
     SELECT $1, order_id, product_id, unit_price, quantity
     FROM public.order_items
     WHERE org_id = 'demo-org'`,
    [targetOrgId],
  );

  if (!orders.rowCount || !orderItems.rowCount) {
    throw new Error("The demo company has no normalized orders to copy. Apply the 3NF migration first.");
  }

  await client.query("COMMIT");
  console.log(JSON.stringify({
    result: "Copied demo sales into the requested company.",
    rowCounts: {
      categories: categories.rowCount,
      customers: customers.rowCount,
      products: products.rowCount,
      orders: orders.rowCount,
      orderItems: orderItems.rowCount,
    },
  }));
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  const message = error instanceof Error ? error.message : "The demo sales seed failed.";
  console.error(message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
