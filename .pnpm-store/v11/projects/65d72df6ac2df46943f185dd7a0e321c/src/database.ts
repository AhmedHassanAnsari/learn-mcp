import { env } from "cloudflare:workers";
import type { QueryResultRow } from "pg";

import { createPgClient } from "./pg-client";

export type DbRow = QueryResultRow;

export async function queryDatabase<Row extends QueryResultRow>(
  query: string,
  values: readonly (string | number | Date | null)[] = [],
): Promise<Row[]> {
  const client = createPgClient(env.postgress);
  try {
    await client.connect();
    const result = await client.query<Row>(query, [...values]);
    return result.rows;
  } finally {
    await client.end().catch(() => {});
  }
}
