import { env } from "cloudflare:workers";
import type { Client, QueryResultRow } from "pg";

import { createPgClient } from "./pg-client";

export type DbRow = QueryResultRow;
export type TenantDatabase = Client;

/** Run every business-data operation in one tenant-scoped transaction. */
export async function forTenant<Result>(
  orgId: string,
  operation: (client: TenantDatabase) => Promise<Result>,
): Promise<Result> {
  if (!orgId.trim()) throw new Error("A verified company is required for business data access.");

  const client = createPgClient(env.HYPERDRIVE.connectionString);
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}
