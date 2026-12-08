import Database from "better-sqlite3";
import { betterAuth } from "better-auth";

import { buildAuthOptions } from "./auth-options";

// This in-memory SQLite connection exists only for Better Auth's schema CLI.
// D1 and this SQLite driver share SQL syntax; the deployed Worker still uses D1.
export const auth = betterAuth({
  ...buildAuthOptions({
    AUTH_DB: {} as D1Database,
    BETTER_AUTH_SECRET: "schema-generation-only-secret-not-for-deployment",
    GOOGLE_CLIENT_ID: "schema-generation-only-client-id",
    GOOGLE_CLIENT_SECRET: "schema-generation-only-client-secret",
  }),
  database: new Database(":memory:"),
});
