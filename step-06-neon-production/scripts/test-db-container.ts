import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";

import { createPgClient } from "../src/pg-client.ts";

const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
const containerName = `learn-mcp-step-06-test-${suffix}`;
const databaseName = `step06_test_${suffix}`;
const password = randomBytes(24).toString("base64url");
let containerStarted = false;

function docker(args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

try {
  docker([
    "run", "--detach", "--rm", "--name", containerName,
    "--env", `POSTGRES_USER=postgres`,
    "--env", `POSTGRES_PASSWORD=${password}`,
    "--env", `POSTGRES_DB=${databaseName}`,
    "--publish", "127.0.0.1::5432",
    "postgres:17-alpine",
  ]);
  containerStarted = true;

  const mappedPort = docker(["port", containerName, "5432/tcp"]);
  const port = mappedPort.match(/:(\d+)$/)?.[1];
  if (!port) throw new Error("Docker did not report a local PostgreSQL port.");
  const connectionString = `postgresql://postgres:${password}@127.0.0.1:${port}/${databaseName}?sslmode=disable`;

  let ready = false;
  let lastConnectionError: unknown;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const client = createPgClient(connectionString);
    try {
      await client.connect();
      await client.query("SELECT 1");
      ready = true;
      break;
    } catch (error) {
      lastConnectionError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      await client.end().catch(() => {});
    }
  }
  if (!ready) {
    const detail = lastConnectionError instanceof Error ? ` ${lastConnectionError.message}` : "";
    throw new Error(`The disposable PostgreSQL container did not become ready in time.${detail}`);
  }

  const env = { ...process.env, DATABASE_URL: connectionString };
  const migration = spawnSync(process.execPath, [
    "--experimental-strip-types", "scripts/migrate.ts", "--local-test-database",
  ], { env, stdio: "inherit" });
  if (migration.error) throw migration.error;
  if (migration.status !== 0) throw new Error(`Local test migrations failed (${migration.status ?? "signal"}).`);

  const integration = spawnSync(process.execPath, [
    "--experimental-strip-types", "scripts/test-database.ts",
  ], { env: { ...env, TEST_DATABASE_URL: connectionString }, stdio: "inherit" });
  if (integration.error) throw integration.error;
  if (integration.status !== 0) throw new Error(`PostgreSQL integration checks failed (${integration.status ?? "signal"}).`);
} finally {
  if (containerStarted) {
    try {
      docker(["rm", "--force", containerName]);
    } catch {
      // Docker's --rm removes the container when it stops; cleanup is best effort.
    }
  }
}
