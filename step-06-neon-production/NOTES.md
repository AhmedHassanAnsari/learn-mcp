https://learn-mcp-step-06.ahmed-stockroom.workers.dev/mcp

# Step 06 Notes

## Deployment and database

- The Worker is `learn-mcp-step-06` and its production Neon branch is `step-06`.
- The development Neon branch is `development`; the local development connection is stored in the ignored `.dev.database-url` file.
- Production migrations 001–005 are applied. The `stockroom_connector` role can log in and has `BYPASSRLS=false`.
- Production data access uses the `learn-mcp-step-06-prod` Hyperdrive config with query caching disabled.
- The Worker was deployed with the `HYPERDRIVE` binding. The Hyperdrive metrics screenshot is `HYPERDRIVE METRICS.png`.

## Automated checks

- Wrangler type generation and TypeScript typechecking passed.
- Vitest passed: 4 files and 15 tests.
- The architecture check passed: 26 fixed SQL definitions checked for company scoping.
- Disposable PostgreSQL integration checks passed: 33. They verify `BYPASSRLS=false`, forced RLS and matching `USING`/`WITH CHECK` policies on all 10 business tables, tenant visibility, write rejection, cursor paging, current-price copying, and transaction rollback.
- The query check requires an explicit `org_id` predicate in each fixed `SELECT`; the database checks enforce RLS independently if a query predicate is missing.

## Client checks

- In Claude, `list_orders` and `get_sales_summary` worked and returned no rows for the signed-in company. `create_order` also worked in Claude. Evidence is in `claude.png` and `claude1.png`.
- ChatGPT has not been tested because its tools are unavailable; it is currently not loading tools for any MCP server. There is no `chatgpt.png` screenshot.

## Reflection

What I learned: I learned about Hyperdrive and row-level security.
What was hard and how I got past it: Nothing was too hard.
What I will learn next on my own: I will learn more about security in depth and Hyperdrives.
