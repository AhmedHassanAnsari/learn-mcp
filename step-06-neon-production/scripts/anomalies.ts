import { createPgClient } from "../src/pg-client.ts";
import { expectedBranchId, getConnectionString } from "./connection.ts";

const branchId = expectedBranchId();
const client = createPgClient(await getConnectionString());

try {
  await client.connect();
  const identity = await client.query<{ branch_id: string | null }>(
    "SELECT current_setting('neon.branch_id', true) AS branch_id",
  );
  const observedBranchId = identity.rows[0]?.branch_id;
  if (observedBranchId && observedBranchId !== branchId) {
    throw new Error("Connected Neon branch ID could not be verified; anomaly queries were not run.");
  }

  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-org"]);
  const updateBefore = await client.query(
    `SELECT customer_city, count(*)::int AS rows
     FROM staging.flat_sales
     WHERE org_id = 'demo-org' AND customer_email = 'ava.patel@example.com'
     GROUP BY customer_city ORDER BY customer_city`,
  );
  const updateStatement = `UPDATE staging.flat_sales
    SET customer_city = 'Ottawa'
    WHERE org_id = 'demo-org' AND order_id = 504`;
  await client.query(updateStatement);
  const updateAfter = await client.query(
    `SELECT customer_city, count(*)::int AS rows
     FROM staging.flat_sales
     WHERE org_id = 'demo-org' AND customer_email = 'ava.patel@example.com'
     GROUP BY customer_city ORDER BY customer_city`,
  );
  await client.query("ROLLBACK");

  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-org"]);
  await client.query("SAVEPOINT before_customer_only_insert");
  const insertStatement = `INSERT INTO staging.flat_sales
    (org_id, customer_name, customer_email, customer_city)
    VALUES ('demo-org', 'New Customer', 'new.customer@example.com', 'Boston')`;
  let insertErrorCode = "none";
  try {
    await client.query(insertStatement);
  } catch (error) {
    insertErrorCode = error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "unknown";
    await client.query("ROLLBACK TO SAVEPOINT before_customer_only_insert");
  }
  await client.query("ROLLBACK");

  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ["demo-org"]);
  const deleteBefore = await client.query(
    `SELECT product_name, category_name, unit_price::text AS unit_price, count(*)::int AS rows
     FROM staging.flat_sales
     WHERE org_id = 'demo-org' AND product_name = 'Brass Desk Lamp; Bamboo Monitor Stand'
     GROUP BY product_name, category_name, unit_price`,
  );
  const deleteStatement = `DELETE FROM staging.flat_sales
    WHERE org_id = 'demo-org' AND product_name = 'Brass Desk Lamp; Bamboo Monitor Stand'`;
  const deletedRows = await client.query(deleteStatement);
  const deleteAfter = await client.query(
    `SELECT count(*)::int AS rows
     FROM staging.flat_sales
     WHERE org_id = 'demo-org' AND product_name = 'Brass Desk Lamp; Bamboo Monitor Stand'`,
  );
  await client.query("ROLLBACK");

  console.log(JSON.stringify({
    update: { sql: updateStatement, before: updateBefore.rows, after: updateAfter.rows },
    insert: { sql: insertStatement, sqlState: insertErrorCode, expectedConstraint: "order_id NOT NULL" },
    delete: { sql: deleteStatement, before: deleteBefore.rows, deletedCount: deletedRows.rowCount, after: deleteAfter.rows },
    transactionOutcome: "all demonstration changes rolled back",
  }, null, 2));
} catch (error) {
  const message = error instanceof Error ? error.message : "Anomaly demonstration failed.";
  console.error(message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
