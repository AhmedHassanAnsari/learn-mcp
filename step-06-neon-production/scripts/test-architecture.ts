import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const [server, database, queries, migration] = await Promise.all([
  readFile(resolve("src/server.ts"), "utf8"),
  readFile(resolve("src/database.ts"), "utf8"),
  readFile(resolve("src/business-queries.ts"), "utf8"),
  readFile(resolve("db/migrations/005_production_data_security.sql"), "utf8"),
]);

assert.equal(server.includes("queryDatabase("), false, "server tools must not bypass the tenant transaction helper");
assert.equal((server.match(/forTenant\(tenant\.orgId/g) ?? []).length, 6, "each business data tool must use forTenant");
assert.match(database, /BEGIN[\s\S]*set_config\('app\.tenant_id', \$1, true\)[\s\S]*COMMIT[\s\S]*ROLLBACK/u);

const sqlBlocks = [...queries.matchAll(/(?:export const \w+Sql = `([\s\S]*?)`|\w+: `([\s\S]*?)`)/gu)]
  .map((match) => match[1] ?? match[2] ?? "")
  .filter((sql) => /\b(?:SELECT|UPDATE|DELETE|INSERT)\b/iu.test(sql));
assert.ok(sqlBlocks.length >= 25, "fixed business query definitions should be covered");
for (const sql of sqlBlocks.filter((statement) => /\bSELECT\b/iu.test(statement))) {
  assert.match(sql, /\borg_id\s*=\s*\$1\b/iu, `business query needs its own tenant predicate: ${sql.slice(0, 80)}`);
}
assert.match(queries, /filter_item\.org_id = o\.org_id/u);
assert.match(queries, /WHERE org_id = \$1/u);
assert.match(migration, /NOBYPASSRLS/u);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/u);
assert.match(migration, /FORCE ROW LEVEL SECURITY/u);
assert.match(migration, /WITH CHECK \(org_id = current_setting\(''app\.tenant_id'', true\)\)/u);
assert.match(migration, /REVOKE TRUNCATE/u);

console.log(`Architecture checks passed: ${sqlBlocks.length} SQL definitions checked.`);
