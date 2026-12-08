import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { createPgClient } from "../src/pg-client.ts";
import { expectedBranchId, getConnectionString } from "./connection.ts";

const connectionString = await getConnectionString();
const localTestDatabase = process.argv.includes("--local-test-database");
const branchId = localTestDatabase ? undefined : expectedBranchId();
if (localTestDatabase) {
  const hostname = new URL(connectionString).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(hostname)) {
    throw new Error("--local-test-database only accepts a loopback PostgreSQL connection.");
  }
}
const client = createPgClient(connectionString);

try {
  await client.connect();

  // Neon currently returns NULL if the server does not expose this setting.
  // In that case this script stops before any DDL, rather than guessing.
  if (!localTestDatabase) {
    const identity = await client.query<{ branch_id: string | null }>(
      "SELECT current_setting('neon.branch_id', true) AS branch_id",
    );
    const observedBranchId = identity.rows[0]?.branch_id;
    if (observedBranchId && observedBranchId !== branchId) {
      throw new Error("Connected Neon branch ID could not be verified; no migrations were applied.");
    }
  }

  await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  const migrationDirectory = resolve(process.cwd(), "db/migrations");
  let files = (await readdir(migrationDirectory))
    .filter((name) => /^\d{3}_[a-z0-9_-]+\.sql$/i.test(name))
    .sort((left, right) => left.localeCompare(right));
  const throughIndex = process.argv.indexOf("--through");
  if (throughIndex >= 0) {
    const through = process.argv[throughIndex + 1];
    const finalIndex = files.indexOf(through ?? "");
    if (finalIndex < 0) throw new Error("The --through filename must match a numbered SQL file in db/migrations.");
    files = files.slice(0, finalIndex + 1);
  }

  for (const filename of files) {
    const previouslyApplied = await client.query(
      "SELECT 1 FROM public.schema_migrations WHERE filename = $1",
      [filename],
    );
    if (previouslyApplied.rowCount) continue;

    const sql = await readFile(resolve(migrationDirectory, filename), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations(filename) VALUES ($1)", [filename]);
      await client.query("COMMIT");
      console.log(`Applied ${filename}`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : "unknown";
      console.error(`Migration ${filename} failed (SQLSTATE ${code}).`);
      process.exitCode = 1;
      break;
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "Database migration failed.";
  console.error(message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
