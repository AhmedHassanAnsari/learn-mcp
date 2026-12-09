import { Client } from "pg";

export function createPgClient(connectionString: string): Client {
  const client = new Client({ connectionString });
  client.on("error", (error: Error & { code?: string }) => {
    // Do not log connection details. A listener prevents dropped-connection
    // errors from becoming unhandled EventEmitter errors in the Worker.
    console.error("PostgreSQL client connection error.", error.code ?? "unknown");
  });
  return client;
}
